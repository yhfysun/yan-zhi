import { v4 as uuid } from 'uuid';
import { normalizeAskOptions } from '@yan-zhi/shared';
import { basename } from 'node:path';
import { stat } from 'node:fs/promises';
import { db } from '../db.js';
import {
  createTask,
  findRunningTaskId,
  injectUserMessage,
  resolveToolResult,
  subscribe,
} from '../llm-task-manager.js';
import { createLogger } from './logger.js';
import { imProviders } from './im/index.js';
import {
  IM_PLATFORMS,
  type ImChatSummary,
  type ImConnectorStatus,
  type ImContactSearchResult,
  type ImFeishuUserToken,
  type ImPlatform,
  type ImRecipientKind,
  type ImSendInput,
  type ImFilePayload,
  type ImSearchStrategy,
} from './im/types.js';
import { IM_OUTBOUND_FILE_MAX_BYTES, inferImFileKind, resolveFile } from './im/shared.js';
import { stageImOutboundFile } from './im-storage.js';
import {
  FEISHU_USER_SCOPES,
  FEISHU_USER_TOKEN_KEY,
  buildFeishuAuthorizeUrl,
  completeFeishuOAuth,
  readFeishuUserToken,
  writeFeishuUserToken,
} from './im/providers/feishu-client.js';
import {
  ImMessagingError,
  extractMessageId,
  parseRecipientKind,
  resolveContent,
  validateRecipient,
} from './im/validate.js';
import { createImGoalFromMessage } from './im-goal.js';
import { normalizeImGoalRules, resolveImGoalRoute } from './im-goal-routing.js';
import { handleImGoalApprovalCommand } from './im-goal-approval.js';
import {
  ensureImBotProfile,
  resolveImBotExecution,
  type ImBotExecution,
  type ImBotMessagePolicy,
  type ImBotProfile,
} from './im-bot-profile.js';
import { normalizePermissionMode } from '../tool-permission.js';
import {
  prepareImConnectorConfig,
  readImConnectorConfig,
  redactImConnectorConfig,
} from './im-credentials.js';
import {
  ensureImAccessPolicy,
  evaluateImAccess,
  recordImAccessDenied,
} from './im-access.js';
import {
  advanceImConfirm,
  approvalTerminalResult,
  cancelImApprovalsForConnector,
  cancelImApprovalsForTask,
  countPendingImApprovals,
  createImApproval,
  findImApproval,
  parseImApprovalReply,
  renderConfirmPage,
  updateImApproval,
  IM_APPROVAL_TTL_MS,
  type ImApprovalKind,
  type ImConfirmState,
} from './im-approval.js';
import { enqueueImOutboxDelivery, enqueueImOutboxText, imOutboxCounts } from './im-outbox.js';
import {
  executeImCommand,
  isImCommandAllowed,
  parseImCommand,
  type ImCommandResult,
} from './im-commands.js';
import { bindImSession } from './im-session.js';
import { consumeImPairingCode } from './im-pairing.js';
import {
  appendImAttachmentsToText,
  downloadFeishuImAttachments,
  downloadWecomImAttachment,
  downloadDingtalkImAttachment,
  storeImAttachment,
  type ImAttachmentDescriptor,
  type StoredImAttachment,
} from './im-attachments.js';

// 各平台出站实现已拆到 ./im/providers/，这里保留原导出名供现有调用方与测试使用
export { sendWechatPersonal } from './im/providers/wechat-personal.js';

const logger = createLogger('im');

/** 钉钉 Stream 回调订阅 topic（机器人收消息） */
export const DINGTALK_ROBOT_TOPIC = '/v1.0/im/bot/messages/get';

function now() {
  return Date.now();
}

function closePendingApprovals(
  userId: string,
  connectorId: string,
  status: 'cancelled' | 'expired',
): number {
  const approvals = cancelImApprovalsForConnector(userId, connectorId, status);
  for (const approval of approvals) {
    resolveToolResult(
      approval.taskId,
      approval.callId,
      approvalTerminalResult(approval, status),
    );
  }
  return approvals.length;
}

function rowToConnector(r: any) {
  const fullConfig = readImConnectorConfig(r);
  const redacted = redactImConnectorConfig(r);
  const botProfile = ensureImBotProfile(r.user_id, r.id);
  const accessPolicy = ensureImAccessPolicy(r.user_id, r.id);
  const outbox = imOutboxCounts(r.user_id, r.id);
  // 用户态凭据只留在服务端：对外只回授权状态，不回 token
  const userToken = readFeishuUserToken(fullConfig);
  return {
    id: r.id,
    provider: r.provider,
    name: r.name,
    config: redacted.config,
    secretConfigured: redacted.secretConfigured,
    enabled: !!r.enabled,
    ...(r.provider === 'feishu'
      ? { feishuUserAuth: { linked: !!userToken, name: userToken?.name } }
      : {}),
    botProfile,
    accessPolicy,
    pendingApprovals: countPendingImApprovals(r.user_id, r.id),
    outbox,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listImConnectors(userId: string) {
  const rows = db.prepare(
    'SELECT * FROM im_connector WHERE user_id = ? ORDER BY created_at DESC',
  ).all(userId);
  return (rows as any[]).map(rowToConnector);
}

function sanitizeGoalConnectorConfig(config: Record<string, unknown>): Record<string, unknown> {
  const out = { ...config };
  if (out.goalTemplateId !== undefined) {
    out.goalTemplateId = String(out.goalTemplateId || '').trim().slice(0, 120) || null;
  }
  if (out.goalRules !== undefined) {
    out.goalRules = normalizeImGoalRules(out.goalRules);
  }
  return out;
}

export function createImConnector(
  userId: string,
  input: { provider: string; name: string; config?: Record<string, unknown>; enabled?: boolean },
) {
  if (!input.provider || !IM_PLATFORMS.includes(input.provider as ImPlatform)) {
    throw new Error('provider 必须为 wechat / feishu / wechat-personal / dingtalk');
  }
  if (!input.name) throw new Error('连接器名称为必填项');
  const id = uuid();
  const ts = now();
  // 个人微信（OpenClaw 桥接）：生成桥接令牌，插件侧配置与回调路由共用同一凭据
  const config: Record<string, unknown> = { ...(input.config || {}) };
  if (input.provider === 'wechat-personal' && !config.bridgeToken) {
    config.bridgeToken = uuid();
  }
  const safeConfig = sanitizeGoalConnectorConfig(config);
  const prepared = prepareImConnectorConfig(input.provider, safeConfig);
  db.prepare(
    `INSERT INTO im_connector (id, user_id, provider, name, config_json, config_enc, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    input.provider,
    input.name,
    prepared.safeConfigJson,
    prepared.configEnc,
    input.enabled === false ? 0 : 1,
    ts,
    ts,
  );
  return rowToConnector(db.prepare('SELECT * FROM im_connector WHERE id = ?').get(id));
}

export function updateImConnector(
  userId: string,
  connectorId: string,
  input: { name?: string; config?: Record<string, unknown>; enabled?: boolean },
) {
  const existing = db.prepare('SELECT * FROM im_connector WHERE id = ? AND user_id = ?').get(connectorId, userId) as any;
  if (!existing) throw new Error('连接器不存在');
  const sets: string[] = [];
  const vals: any[] = [];
  if (input.name !== undefined) {
    sets.push('name = ?');
    vals.push(input.name);
  }
  if (input.config !== undefined) {
    // 个人微信：编辑时表单只回传 botName 等字段，绝不能把桥接令牌整体冲掉
    // （否则桥接插件持有的 token 与路由校验脱钩，收消息静默 401）
    const cfgOut: Record<string, unknown> = { ...(input.config as Record<string, unknown>) };
    const existingFullConfig = readImConnectorConfig(existing);
    if (existing.provider === 'wechat-personal') {
      const existingToken = String(existingFullConfig.bridgeToken || '').trim();
      if (!cfgOut.bridgeToken && existingToken) cfgOut.bridgeToken = existingToken;
      else if (!cfgOut.bridgeToken) cfgOut.bridgeToken = uuid();
    }
    // 飞书：用户态 token 是服务端专属字段 —— 客户端传什么都不认，只保留库里已有值
    if (existing.provider === 'feishu') {
      delete cfgOut[FEISHU_USER_TOKEN_KEY];
      if (existingFullConfig[FEISHU_USER_TOKEN_KEY]) {
        cfgOut[FEISHU_USER_TOKEN_KEY] = existingFullConfig[FEISHU_USER_TOKEN_KEY];
      }
    }
    const prepared = prepareImConnectorConfig(existing.provider, sanitizeGoalConnectorConfig(cfgOut), existing);
    sets.push('config_json = ?');
    vals.push(prepared.safeConfigJson);
    sets.push('config_enc = ?');
    vals.push(prepared.configEnc);
  }
  if (input.enabled !== undefined) {
    sets.push('enabled = ?');
    vals.push(input.enabled ? 1 : 0);
  }
  if (sets.length === 0) return rowToConnector(existing);
  sets.push('updated_at = ?');
  vals.push(now(), connectorId);
  db.prepare(`UPDATE im_connector SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  if (input.enabled === false) {
    closePendingApprovals(userId, connectorId, 'cancelled');
  }
  return rowToConnector(db.prepare('SELECT * FROM im_connector WHERE id = ?').get(connectorId));
}

export function deleteImConnector(userId: string, connectorId: string) {
  const existing = db.prepare('SELECT id FROM im_connector WHERE id = ? AND user_id = ?').get(connectorId, userId);
  if (!existing) throw new Error('连接器不存在');
  closePendingApprovals(userId, connectorId, 'cancelled');
  db.prepare('DELETE FROM im_bot_profile WHERE connector_id = ? AND user_id = ?').run(connectorId, userId);
  db.prepare('DELETE FROM im_connector WHERE id = ?').run(connectorId);
  return true;
}

export interface ImSendMeta {
  recipientKind?: ImRecipientKind;
}

interface ImOutboundAuditEntry {
  userId: string;
  connectorId: string;
  provider: string;
  recipientKind: ImRecipientKind | null;
  recipient: string;
  contentKind: 'text' | 'image' | 'file';
  fileName: string | null;
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
  messageId?: string | null;
}

/** 审计写入失败只告警，不影响发送结果。 */
function recordImOutbound(entry: ImOutboundAuditEntry) {
  try {
    db.prepare(
      `INSERT INTO im_outbound_audit
         (id, user_id, connector_id, provider, recipient_kind, recipient, content_kind, file_name,
          ok, error_code, error_message, message_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uuid(),
      entry.userId,
      entry.connectorId,
      entry.provider,
      entry.recipientKind,
      entry.recipient,
      entry.contentKind,
      entry.fileName,
      entry.ok ? 1 : 0,
      entry.errorCode || null,
      entry.errorMessage || null,
      entry.messageId || null,
      now(),
    );
  } catch (error) {
    logger.warn(`IM 出站审计写入失败: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function sendImMessage(
  userId: string,
  connectorId: string,
  input: ImSendInput,
  meta: ImSendMeta = {},
) {
  const connector = db.prepare('SELECT * FROM im_connector WHERE id = ? AND user_id = ?').get(connectorId, userId) as any;
  if (!connector) throw new Error('连接器不存在');
  if (!connector.enabled) throw new Error('连接器已禁用');
  if (!input.to) throw new Error('to 为必填项');
  if (!input.content && !input.file) throw new Error('content 或 file 至少提供一个');

  const config = readImConnectorConfig(connector);
  const provider = imProviders.require(connector.provider);
  if (input.file && !provider.capabilities.supportsFile) {
    throw new ImMessagingError('unsupported_content', `${connector.provider} 暂不支持附件发送`);
  }
  const fileKind = input.file
    ? inferImFileKind(input.file, input.file.name || (input.file.path ? basename(input.file.path) : ''))
    : null;
  const audit: ImOutboundAuditEntry = {
    userId,
    connectorId: connector.id,
    provider: connector.provider,
    recipientKind: meta.recipientKind || null,
    recipient: input.to,
    contentKind: fileKind === 'image' ? 'image' : input.file ? 'file' : 'text',
    fileName: input.file?.name || (input.file?.path ? basename(input.file.path) : null),
    ok: false,
  };
  try {
    const result = await provider.send(config, input);
    recordImOutbound({ ...audit, ok: true, messageId: extractMessageId(result) });
    return result;
  } catch (error) {
    recordImOutbound({
      ...audit,
      errorCode: error instanceof ImMessagingError ? error.code : 'send_failed',
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

export async function queueImFileMessage(
  userId: string,
  connectorId: string,
  input: ImSendInput,
) {
  const connector = db.prepare(
    'SELECT * FROM im_connector WHERE id = ? AND user_id = ?',
  ).get(connectorId, userId) as any;
  if (!connector) throw new Error('连接器不存在');
  if (!connector.enabled) throw new Error('连接器已禁用');
  if (!input.to || !input.file) throw new Error('附件发送需要 to 与 file');
  const provider = imProviders.require(connector.provider);
  if (!provider.capabilities.supportsFile) {
    throw new ImMessagingError('unsupported_content', `${connector.provider} 暂不支持附件发送`);
  }
  const file = await stageImOutboundFile({ userId, connectorId, file: input.file });
  const ids = enqueueImOutboxDelivery({
    userId,
    connectorId,
    recipient: input.to,
    receiveIdType: input.receiveIdType,
    text: input.content,
    files: [file],
  });
  return {
    queued: true,
    ids,
    file: { name: file.name, kind: file.kind },
  };
}

export async function testImConnector(userId: string, connectorId: string) {
  const connector = db.prepare('SELECT * FROM im_connector WHERE id = ? AND user_id = ?').get(connectorId, userId) as any;
  if (!connector) throw new Error('连接器不存在');
  const config = readImConnectorConfig(connector);
  return imProviders.require(connector.provider).test(config);
}

/** 各连接器当前是否可用。探测失败返回 ready=false，不抛异常。 */
export async function getImStatus(userId: string, platform?: string): Promise<ImConnectorStatus[]> {
  const target = (platform || '').trim();
  if (target && !IM_PLATFORMS.includes(target as ImPlatform)) {
    throw new ImMessagingError('platform_unavailable', `不支持的 IM 平台: ${target}`);
  }
  const rows = (target
    ? db.prepare('SELECT * FROM im_connector WHERE user_id = ? AND provider = ? ORDER BY created_at ASC').all(userId, target)
    : db.prepare('SELECT * FROM im_connector WHERE user_id = ? ORDER BY created_at ASC').all(userId)) as any[];

  return Promise.all(
    rows.map(async (row) => {
      const provider = imProviders.require(row.provider);
      const userToken =
        row.provider === 'feishu' ? readFeishuUserToken(readImConnectorConfig(row)) : null;
      const base = {
        connectorId: row.id,
        name: row.name,
        platform: row.provider as ImPlatform,
        enabled: !!row.enabled,
        sendingMode: provider.capabilities.sendingMode,
        ...(row.provider === 'feishu'
          ? { userAuth: { linked: !!userToken, name: userToken?.name } }
          : {}),
      };
      if (!row.enabled) return { ...base, ready: false, error: '连接器已禁用' };
      try {
        const tested = await provider.test(readImConnectorConfig(row));
        return { ...base, ready: true, ...(tested.note ? { note: tested.note } : {}) };
      } catch (error) {
        return {
          ...base,
          ready: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
}

const IM_PLATFORM_LABEL: Record<ImPlatform, string> = {
  feishu: '飞书',
  wechat: '企业微信',
  'wechat-personal': '个人微信',
  dingtalk: '钉钉',
};

function requireImConnector(userId: string, platform?: string, connectorId?: string) {
  const targetId = (connectorId || '').trim();
  const targetPlatform = (platform || '').trim();
  if (targetId) {
    const row = db.prepare('SELECT * FROM im_connector WHERE id = ? AND user_id = ?').get(targetId, userId) as any;
    if (!row) throw new ImMessagingError('validation_failed', '连接器不存在');
    if (!row.enabled) {
      throw new ImMessagingError('not_linked', `连接器「${row.name}」已禁用，请先在连接页启用`);
    }
    if (targetPlatform && row.provider !== targetPlatform) {
      throw new ImMessagingError(
        'validation_failed',
        `连接器「${row.name}」属于 ${row.provider}，与 platform=${targetPlatform} 不一致`,
      );
    }
    return row;
  }
  if (!targetPlatform) {
    throw new ImMessagingError('validation_failed', '需要指定 platform 或 connectorId');
  }
  if (!IM_PLATFORMS.includes(targetPlatform as ImPlatform)) {
    throw new ImMessagingError('platform_unavailable', `不支持的 IM 平台: ${targetPlatform}`);
  }
  const rows = db
    .prepare(
      'SELECT * FROM im_connector WHERE user_id = ? AND provider = ? AND enabled = 1 ORDER BY created_at ASC',
    )
    .all(userId, targetPlatform) as any[];
  if (rows.length === 0) {
    const label = IM_PLATFORM_LABEL[targetPlatform as ImPlatform] || targetPlatform;
    throw new ImMessagingError(
      'platform_unavailable',
      `没有可用的${label}连接器，请先在连接页添加并启用`,
    );
  }
  if (rows.length > 1) {
    const candidates = rows.map((r) => `${r.name}(${r.id})`).join('、');
    throw new ImMessagingError(
      'ambiguous_connector',
      `存在多个 ${targetPlatform} 连接器：${candidates}，请用 connectorId 指定`,
    );
  }
  return rows[0];
}

export interface ImUnifiedSendInput {
  platform?: string;
  connectorId?: string;
  recipientKind?: string;
  recipientId: string;
  text?: string;
  filePath?: string;
}

/** 平台无关发送：按 platform 自动选连接器，收件人与内容按该平台能力校验。 */
export async function sendImMessageUnified(userId: string, input: ImUnifiedSendInput) {
  const connector = requireImConnector(userId, input.platform, input.connectorId);
  const provider = imProviders.require(connector.provider);
  const kind = parseRecipientKind(input.recipientKind);
  const recipientId = validateRecipient(provider.capabilities, kind, input.recipientId);
  const content = resolveContent(provider.capabilities, input);
  const result = await sendImMessage(
    userId,
    connector.id,
    {
      to: recipientId,
      content: content.kind === 'text' ? content.text : undefined,
      file:
        content.kind === 'file' && content.filePath
          ? { path: content.filePath, name: basename(content.filePath) }
          : undefined,
      receiveIdType:
        connector.provider === 'feishu' ? (kind === 'group' ? 'chat_id' : 'open_id') : undefined,
    },
    { recipientKind: kind },
  );
  return {
    ok: true,
    platform: connector.provider as ImPlatform,
    connectorId: connector.id,
    connectorName: connector.name,
    recipientKind: kind,
    recipientId,
    contentKind: content.kind,
    messageId: extractMessageId(result),
    result,
  };
}

function persistFeishuUserToken(connectorId: string, token: ImFeishuUserToken | null) {
  const row = db.prepare('SELECT * FROM im_connector WHERE id = ?').get(connectorId) as any;
  if (!row) return;
  const next = writeFeishuUserToken(readImConnectorConfig(row), token);
  const prepared = prepareImConnectorConfig(row.provider, next, row);
  db.prepare('UPDATE im_connector SET config_json = ?, config_enc = ?, updated_at = ? WHERE id = ?').run(
    prepared.safeConfigJson,
    prepared.configEnc,
    now(),
    connectorId,
  );
}

function userTokenPersister(connectorId: string, provider: string) {
  return provider === 'feishu'
    ? (token: ImFeishuUserToken) => persistFeishuUserToken(connectorId, token)
    : undefined;
}

function parseSearchStrategy(raw?: string): 'auto' | ImSearchStrategy {
  const value = (raw || '').trim().toLowerCase();
  if (!value || value === 'auto') return 'auto';
  if (value === 'oauth' || value === 'contacts') return value;
  throw new ImMessagingError('validation_failed', 'strategy 只能是 auto / oauth / contacts');
}

export interface ImContactSearchInput {
  platform?: string;
  connectorId?: string;
  query: string;
  strategy?: string;
  maxResults?: number;
}

/** 按姓名找联系人：feishu 支持 OAuth 搜索与通讯录遍历，auto 优先用户态。 */
export async function searchImContacts(userId: string, input: ImContactSearchInput) {
  const connector = requireImConnector(userId, input.platform, input.connectorId);
  const provider = imProviders.require(connector.provider);
  if (!provider.capabilities.supportsContactSearch || !provider.searchUsers) {
    const label = IM_PLATFORM_LABEL[connector.provider as ImPlatform] || connector.provider;
    throw new ImMessagingError('unsupported_content', `${label} 暂不支持联系人搜索`);
  }
  const result = await provider.searchUsers(readImConnectorConfig(connector), input.query, {
    strategy: parseSearchStrategy(input.strategy),
    maxResults: input.maxResults,
    onUserToken: userTokenPersister(connector.id, connector.provider),
  });
  return {
    ...result,
    connectorId: connector.id,
    connectorName: connector.name,
    platform: connector.provider as ImPlatform,
  };
}

export interface ImChatListInput {
  platform?: string;
  connectorId?: string;
  types?: string;
}

export async function listImChats(
  userId: string,
  input: ImChatListInput = {},
): Promise<ImChatSummary[]> {
  const connector = requireImConnector(userId, input.platform, input.connectorId);
  const provider = imProviders.require(connector.provider);
  if (!provider.capabilities.supportsChatList || !provider.listChats) {
    const label = IM_PLATFORM_LABEL[connector.provider as ImPlatform] || connector.provider;
    throw new ImMessagingError('unsupported_content', `${label} 暂不支持列出会话`);
  }
  return provider.listChats(readImConnectorConfig(connector), input.types, {
    onUserToken: userTokenPersister(connector.id, connector.provider),
  });
}

// ───────────────────────── 飞书用户态 OAuth ─────────────────────────

const OAUTH_PENDING_TTL_MS = 10 * 60_000;
const pendingFeishuOAuth = new Map<
  string,
  { userId: string; connectorId: string; redirectUri: string; expiresAt: number }
>();

function requireOwnedConnector(userId: string, connectorId: string) {
  const row = db
    .prepare('SELECT * FROM im_connector WHERE id = ? AND user_id = ?')
    .get(connectorId, userId) as any;
  if (!row) throw new ImMessagingError('validation_failed', '连接器不存在');
  if (row.provider !== 'feishu') {
    throw new ImMessagingError('validation_failed', '只有飞书连接器支持用户授权');
  }
  return row;
}

/** 发起授权：返回浏览器可打开的 URL，用户在飞书完成授权后回调换 token。 */
export function startFeishuOAuth(userId: string, connectorId: string, redirectUri: string) {
  const row = requireOwnedConnector(userId, connectorId);
  const config = readImConnectorConfig(row);
  if (!config.appId || !config.appSecret) {
    throw new ImMessagingError('not_linked', '飞书连接器缺少 appId/appSecret');
  }
  let redirect: URL;
  try {
    redirect = new URL(redirectUri);
  } catch {
    throw new ImMessagingError('validation_failed', 'redirectUri 必须是合法 URL');
  }
  if (!/^https?:$/.test(redirect.protocol) || redirect.pathname !== '/api/im/feishu/oauth/callback') {
    throw new ImMessagingError(
      'validation_failed',
      'redirectUri 必须指向本服务的 /api/im/feishu/oauth/callback',
    );
  }
  const nowTs = Date.now();
  for (const [key, value] of pendingFeishuOAuth) {
    if (value.expiresAt < nowTs) pendingFeishuOAuth.delete(key);
  }
  const state = uuid();
  pendingFeishuOAuth.set(state, {
    userId,
    connectorId,
    redirectUri,
    expiresAt: nowTs + OAUTH_PENDING_TTL_MS,
  });
  return {
    url: buildFeishuAuthorizeUrl({ appId: String(config.appId), redirectUri, state }),
    state,
    scope: FEISHU_USER_SCOPES,
    redirectUri,
  };
}

/** OAuth 回调：校验 state 归属与有效期，换取并加密保存用户态凭据。 */
export async function completeFeishuOAuthCallback(state: string, code: string) {
  const pending = pendingFeishuOAuth.get(state);
  if (!pending || pending.expiresAt < Date.now()) {
    pendingFeishuOAuth.delete(state);
    throw new ImMessagingError('oauth_failed', '授权已过期或 state 无效，请重新发起授权');
  }
  pendingFeishuOAuth.delete(state);
  const row = db
    .prepare('SELECT * FROM im_connector WHERE id = ? AND user_id = ?')
    .get(pending.connectorId, pending.userId) as any;
  if (!row) throw new ImMessagingError('validation_failed', '连接器不存在');
  const token = await completeFeishuOAuth(
    readImConnectorConfig(row),
    code,
    pending.redirectUri,
  );
  persistFeishuUserToken(row.id, token);
  return {
    connectorId: row.id,
    name: token.name,
    openId: token.openId,
    scope: token.scope,
    expiresAt: token.expiresAt,
  };
}

export function getFeishuOAuthStatus(userId: string, connectorId: string) {
  const row = requireOwnedConnector(userId, connectorId);
  const token = readFeishuUserToken(readImConnectorConfig(row));
  return {
    linked: !!token,
    name: token?.name,
    openId: token?.openId,
    scope: token?.scope,
    expiresAt: token?.expiresAt,
    refreshable: !!token?.refreshToken,
  };
}

export function disconnectFeishuOAuth(userId: string, connectorId: string) {
  const row = requireOwnedConnector(userId, connectorId);
  persistFeishuUserToken(row.id, null);
  return { linked: false };
}

export function listImEvents(
  userId: string,
  opts: { connectorId?: string; since?: number; limit?: number } = {},
) {
  const limit = Math.min(opts.limit || 200, 500);
  const since = opts.since || 0;
  let sql: string;
  let params: any[];
  if (opts.connectorId) {
    sql = `SELECT e.* FROM im_inbound_event e
           JOIN im_connector c ON c.id = e.connector_id
           WHERE c.user_id = ? AND e.connector_id = ? AND e.created_at >= ?
           ORDER BY e.created_at ASC LIMIT ?`;
    params = [userId, opts.connectorId, since, limit];
  } else {
    sql = `SELECT e.* FROM im_inbound_event e
           JOIN im_connector c ON c.id = e.connector_id
           WHERE c.user_id = ? AND e.created_at >= ?
           ORDER BY e.created_at ASC LIMIT ?`;
    params = [userId, since, limit];
  }
  const rows = db.prepare(sql).all(...params) as any[];
  return rows.map((r) => ({
    id: r.id,
    connectorId: r.connector_id,
    provider: r.provider,
    externalId: r.external_id,
    fromUser: r.from_user,
    toUser: r.to_user,
    content: r.content,
    createdAt: r.created_at,
  }));
}

// ============================================================
// 飞书入站闭环：收消息 → 建/复会话 → 跑任务 → 回结果
// ============================================================

interface ParsedFeishuInbound {
  messageId: string;
  platformMessageId: string;
  messageType: string;
  text: string;
  openId: string;
  chatId: string;
  chatType: string;
  mentioned: boolean;
  attachments: ImAttachmentDescriptor[];
}

/** 解析飞书 v2 事件体，提取消息 ID / 文本 / 发送者 open_id / 会话 chat_id */
export function parseFeishuInbound(body: any): ParsedFeishuInbound {
  const ev = body?.event || {};
  const sender = ev?.sender?.sender_id || {};
  const message = ev?.message || {};
  const content = message?.content;
  let parsedContent: any = null;

  let text = '';
  if (content !== undefined && content !== null) {
    if (typeof content === 'string') {
      try {
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed === 'object') {
          parsedContent = parsed;
          if (typeof parsed.text === 'string') text = parsed.text;
          else if (Array.isArray(parsed.content)) text = parsed.content.map((c: any) => c?.text || '').join('\n');
          else if (typeof parsed.title === 'string') text = parsed.title;
        } else {
          text = content;
        }
      } catch {
        text = content;
      }
    } else if (typeof content === 'object') {
      parsedContent = content;
      if (typeof content.text === 'string') text = content.text;
    }
  }

  const messageType = String(message?.message_type || '').trim().toLowerCase();
  const attachments: ImAttachmentDescriptor[] = [];
  if (messageType === 'image' && typeof parsedContent?.image_key === 'string' && parsedContent.image_key) {
    attachments.push({
      kind: 'image',
      key: parsedContent.image_key,
      name: String(parsedContent.file_name || ''),
      mimeType: String(parsedContent.mime_type || 'image/*'),
    });
  } else if (
    (messageType === 'file' || messageType === 'media' || messageType === 'audio')
    && typeof parsedContent?.file_key === 'string'
    && parsedContent.file_key
  ) {
    attachments.push({
      kind: 'file',
      key: parsedContent.file_key,
      name: String(parsedContent.file_name || parsedContent.name || ''),
      mimeType: String(parsedContent.mime_type || ''),
    });
  }

  return {
    messageId: String(body?.header?.event_id || message?.message_id || body?.event_id || ''),
    platformMessageId: String(message?.message_id || ''),
    messageType,
    text: text.trim(),
    openId: String(sender?.open_id || body?.sender?.sender_id?.open_id || ''),
    chatId: String(message?.chat_id || ''),
    chatType: String(message?.chat_type || 'p2p'),
    mentioned: (Array.isArray(message?.mentions) && message.mentions.length > 0)
      || /@\S+/.test(text),
    attachments,
  };
}

/** 取用户默认模型（is_default=1 优先，否则最早启用的模型），返回 platformId + modelId。
 *  用户自己的模型优先；没有时回落共享平台（is_public=1）的默认模型。 */
export function getDefaultModel(userId: string): { platformId: string; modelId: string } | null {
  let row = db.prepare(
    'SELECT id, platform_id FROM model WHERE user_id = ? AND enabled = 1 AND is_default = 1 ORDER BY created_at ASC LIMIT 1',
  ).get(userId) as any;
  if (!row) {
    row = db.prepare(
      'SELECT id, platform_id FROM model WHERE user_id = ? AND enabled = 1 ORDER BY created_at ASC LIMIT 1',
    ).get(userId) as any;
  }
  if (!row) {
    // 共享兜底：共享平台或单模型共享（is_public=1）里显式 is_default 的（不抢别家默认语义）
    row = db.prepare(
      `SELECT id, platform_id FROM model WHERE (platform_id IN (SELECT id FROM platform WHERE is_public = 1) OR is_public = 1) AND enabled = 1 AND is_default = 1 ORDER BY created_at ASC LIMIT 1`,
    ).get() as any;
  }
  if (!row) return null;
  return { platformId: row.platform_id, modelId: row.id };
}

/** 查询/创建 IM 联系人 → 会话映射：同一 connector + 同一外部用户复用同一 conversation */
export interface ImConversationExecution extends ImBotExecution {}

export interface ImConversationResolution {
  conversationId: string;
  execution: ImConversationExecution;
}

export function resolveImConversationForInbound(
  connectorId: string,
  externalUser: string,
  userId: string,
  title: string,
  profile: ImBotProfile,
  forceNew = false,
): ImConversationResolution {
  const existing = db.prepare(
    'SELECT conversation_id FROM im_conversation_map WHERE connector_id = ? AND external_user = ?',
  ).get(connectorId, externalUser) as any;
  if (existing?.conversation_id && !forceNew) {
    const conversation = db.prepare(
      `SELECT agent_id, platform_id, model_id, space_id, permission_mode, mode
       FROM conversation WHERE id = ?`,
    ).get(existing.conversation_id) as any;
    if (conversation) {
      const needsFallback = !conversation.agent_id || !conversation.platform_id || !conversation.model_id;
      const fallback = needsFallback ? resolveImBotExecution(userId, profile) : null;
      return {
        conversationId: existing.conversation_id,
        execution: {
          mode: conversation.mode || fallback?.mode || profile.mode,
          agentId: conversation.agent_id || fallback?.agentId || profile.agentId,
          platformId: conversation.platform_id || fallback?.platformId || '',
          modelId: conversation.model_id || fallback?.modelId || '',
          reasoningEffort: profile.reasoningEffort,
          spaceId: conversation.space_id || fallback?.spaceId || profile.spaceId,
          permissionMode: normalizePermissionMode(conversation.permission_mode),
          pathGuard: profile.pathGuard,
        },
      };
    }
  }

  const execution = resolveImBotExecution(userId, profile);
  const convId = uuid();
  const ts = now();
  db.prepare(
    `INSERT INTO conversation (
       id, user_id, title, agent_id, platform_id, model_id, space_id,
       mcp_servers_json, skill_ids_json, system_prompt, pinned, permission_mode, mode, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', NULL, 0, ?, ?, ?, ?)`,
  ).run(
    convId,
    userId,
    title,
    execution.agentId,
    execution.platformId,
    execution.modelId,
    execution.spaceId,
    execution.permissionMode,
    execution.mode,
    ts,
    ts,
  );
  bindImSession(connectorId, externalUser, convId, userId);
  return { conversationId: convId, execution };
}

/** 读取会话最后一条非空助手回复（排除占位/超长循环兜底文案） */
function readLastAssistantReply(conversationId: string): string {
  const row = db.prepare(
    `SELECT content FROM message
     WHERE conversation_id = ? AND role = 'assistant'
       AND content IS NOT NULL AND content != ''
       AND content NOT LIKE '已达到最大循环数%'
     ORDER BY created_at DESC LIMIT 1`,
  ).get(conversationId) as any;
  return row?.content ? String(row.content) : '';
}

interface ImClosedLoopPayload {
  connectorId: string | undefined;
  userId: string;
  provider: ImPlatform;
  externalId: string;
  text: string;
  senderId: string;
  fromUser: string;
  toUser: string;
  isGroup: boolean;
  mentioned: boolean;
  replyTo: string;
  receiveIdType?: string;
  rawJson: string;
  attachments?: StoredImAttachment[];
}

export type ImInboundAction = 'create' | 'queue' | 'steer';

export function decideImInboundAction(
  policy: ImBotMessagePolicy,
  hasRunningTask: boolean,
): ImInboundAction {
  if (!hasRunningTask) return 'create';
  return policy === 'steer' ? 'steer' : 'queue';
}

interface PendingImMessage {
  id: string;
  conversation_id: string;
  user_id: string;
  payload_json: string;
  status: string;
  task_id?: string | null;
}

const queueDrainWatchers = new Set<string>();
const activeResultDeliveries = new Map<string, Promise<void>>();

function watchTaskForQueueDrain(taskId: string, conversationId: string): void {
  if (queueDrainWatchers.has(taskId)) return;
  queueDrainWatchers.add(taskId);
  subscribe(taskId, 0, (event) => {
    if (event.type !== 'task:completed' && event.type !== 'task:error' && event.type !== 'task:aborted') return;
    queueDrainWatchers.delete(taskId);
    const delivery = activeResultDeliveries.get(conversationId);
    if (!delivery) drainImQueue(conversationId);
  });
}

function enqueueImPendingMessage(
  p: ImClosedLoopPayload,
  conversationId: string,
): string {
  const id = uuid();
  const ts = now();
  db.prepare(
    `INSERT INTO im_pending_message (
       id, conversation_id, user_id, payload_json, status, task_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'pending', NULL, ?, ?)`,
  ).run(id, conversationId, p.userId, JSON.stringify(p), ts, ts);
  return id;
}

function takeNextPendingMessage(conversationId: string): PendingImMessage | null {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = db.prepare(
      `SELECT id, conversation_id, user_id, payload_json, status, task_id
       FROM im_pending_message
       WHERE conversation_id = ? AND status = 'pending'
       ORDER BY created_at ASC
       LIMIT 1`,
    ).get(conversationId) as PendingImMessage | undefined;
    if (!row) return null;
    const changed = db.prepare(
      `UPDATE im_pending_message
       SET status = 'running', updated_at = ?
       WHERE id = ? AND status = 'pending'`,
    ).run(now(), row.id).changes;
    if (changed) return { ...row, status: 'running' };
  }
  return null;
}

function finishPendingMessage(id: string, status: 'running' | 'done' | 'failed', taskId?: string): void {
  db.prepare(
    `UPDATE im_pending_message
     SET status = ?, task_id = COALESCE(?, task_id), updated_at = ?
     WHERE id = ?`,
  ).run(status, taskId || null, now(), id);
}

function createImTaskForResolved(
  p: ImClosedLoopPayload,
  resolved: ImConversationResolution,
  watchQueue = true,
): string {
  const taskId = createTask({
    conversationId: resolved.conversationId,
    userId: p.userId,
    platformId: resolved.execution.platformId,
    modelId: resolved.execution.modelId,
    userContent: p.text,
    agentId: resolved.execution.agentId,
    includeUiTools: true,
    options: resolved.execution.reasoningEffort === 'auto'
      ? undefined
      : { reasoningEffort: resolved.execution.reasoningEffort },
    pathGuard: resolved.execution.pathGuard,
    origin: 'im',
    offlinePolicy: 'skip',
  });
  watchImTaskInteractions(taskId, p, resolved.conversationId);
  if (watchQueue) watchTaskForQueueDrain(taskId, resolved.conversationId);
  return taskId;
}

function queueImReply(
  p: ImClosedLoopPayload,
  content: string,
  card?: Record<string, any>,
): void {
  if (!p.connectorId || !p.replyTo) return;
  enqueueImOutboxText({
    userId: p.userId,
    connectorId: p.connectorId,
    recipient: p.replyTo,
    receiveIdType: p.receiveIdType,
    text: content,
    card,
  });
}

export const IM_TASK_DELIVERY_FILE_LIMIT = 5;

export async function queueImTaskCompletionDelivery(input: {
  userId: string;
  connectorId: string;
  recipient: string;
  receiveIdType?: string | null;
  conversationId: string;
  taskId: string;
  text?: string;
}): Promise<{ textRows: number; fileRows: number; skippedFiles: number }> {
  const rows = db.prepare(
    `SELECT f.name, f.path, f.mime_type, f.size, f.created_at
     FROM conversation_file f
     JOIN conversation_file_task t ON t.file_id = f.id
     WHERE f.conversation_id = ? AND f.user_id = ? AND f.category = 'deliverable'
       AND t.task_id = ?
     ORDER BY f.created_at ASC, f.rowid ASC
     LIMIT 50`,
  ).all(input.conversationId, input.userId, input.taskId) as any[];

  const files: ImFilePayload[] = [];
  const seenPaths = new Set<string>();
  let skippedFiles = 0;
  for (const row of rows) {
    const path = String(row.path || '').trim();
    if (!path || seenPaths.has(path)) continue;
    seenPaths.add(path);
    if (files.length >= IM_TASK_DELIVERY_FILE_LIMIT) {
      skippedFiles += 1;
      continue;
    }
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size > IM_OUTBOUND_FILE_MAX_BYTES) {
        skippedFiles += 1;
        continue;
      }
      const name = String(row.name || basename(path)).trim() || basename(path);
      const mimeType = String(row.mime_type || '').trim();
      const file: ImFilePayload = {
        name,
        path,
        mimeType: mimeType || undefined,
      };
      file.kind = inferImFileKind(file, name);
      files.push(file);
    } catch {
      skippedFiles += 1;
    }
  }

  const text = [
    String(input.text || '').trim(),
    skippedFiles ? `有 ${skippedFiles} 个交付附件未回传（超过 20MB、文件不可用或数量超限）。` : '',
  ].filter(Boolean).join('\n\n');
  const ids = enqueueImOutboxDelivery({
    userId: input.userId,
    connectorId: input.connectorId,
    recipient: input.recipient,
    receiveIdType: input.receiveIdType,
    text,
    files,
  });
  return {
    textRows: Math.max(0, ids.length - files.length),
    fileRows: files.length,
    skippedFiles,
  };
}

function approvalKindForTool(toolName: string): ImApprovalKind | null {
  if (toolName === '_tool_authorize') return 'tool_auth';
  if (toolName === '_path_authorize') return 'path_auth';
  if (toolName === 'ask_user') return 'ask_user';
  if (toolName === 'confirm_user') return 'confirm_user';
  return null;
}

function renderApprovalPrompt(kind: ImApprovalKind, payload: Record<string, any>): string {
  if (kind === 'tool_auth') {
    return [
      '【需要工具授权】',
      `工具：${String(payload.toolName || '未知工具')}`,
      String(payload.argsPreview || '').slice(0, 1200),
      '回复“同意”批准本任务内使用，回复“拒绝”放弃。',
    ].filter(Boolean).join('\n');
  }
  if (kind === 'path_auth') {
    const items = Array.isArray(payload.items) ? payload.items : [];
    return [
      '【需要访问确认】',
      `工具：${String(payload.toolName || '未知工具')}`,
      payload.dangerWhy ? `风险：${payload.dangerWhy}` : '',
      items.map((item: any) => `${item.action || '访问'}：${item.absPath || item.rawPath || ''}`).join('\n'),
      '回复“同意”仅允许本次，回复“拒绝”取消。',
    ].filter(Boolean).join('\n');
  }
  if (kind === 'ask_user') {
    const opts = normalizeAskOptions(payload.options) || [];
    const options = opts
      .map((option, index) => `${index + 1}. ${option}`)
      .join('\n');
    return [
      '【需要你的回答】',
      String(payload.question || '请补充信息'),
      options,
      options ? '回复数字或直接输入答案。' : '直接回复答案。',
    ].filter(Boolean).join('\n');
  }
  const state = payload.state as ImConfirmState | undefined;
  return state ? renderConfirmPage(state) : '【需要确认】请回复“取消”结束，或回到应用处理。';
}

function watchImTaskInteractions(
  taskId: string,
  p: ImClosedLoopPayload,
  conversationId: string,
): void {
  if (!p.connectorId) return;
  subscribe(taskId, 0, (event) => {
    if (event.type === 'tool:execute') {
      const raw = event as any;
      const toolName = String(raw.toolName || '');
      const kind = approvalKindForTool(toolName);
      if (!kind || !raw.callId) return;
      const payload: Record<string, any> = kind === 'confirm_user'
        ? {
            title: String(raw.args?.title || '用户确认'),
            state: {
              title: String(raw.args?.title || '用户确认'),
              pages: (Array.isArray(raw.args?.pages) ? raw.args.pages : []).map((pg: any) => ({
                ...pg,
                options: normalizeAskOptions(pg?.options),
              })),
              index: 0,
              answers: [],
            },
          }
        : { ...(raw.args || {}) };
      const approval = createImApproval({
        userId: p.userId,
        connectorId: p.connectorId!,
        conversationId,
        taskId,
        callId: String(raw.callId),
        kind,
        senderId: p.senderId,
        replyTo: p.replyTo,
        receiveIdType: p.receiveIdType,
        payload,
      });
      if (approval.status === 'pending') queueImReply(p, renderApprovalPrompt(kind, payload));
      return;
    }
    if (event.type === 'task:completed' || event.type === 'task:error' || event.type === 'task:aborted') {
      cancelImApprovalsForTask(taskId, event.type === 'task:completed' ? 'expired' : 'cancelled');
    }
  });
}

function currentMappedConversation(connectorId: string, externalUser: string): string | null {
  const row = db.prepare(
    'SELECT conversation_id FROM im_conversation_map WHERE connector_id = ? AND external_user = ?',
  ).get(connectorId, externalUser) as { conversation_id?: string } | undefined;
  return row?.conversation_id || null;
}

function handleImApprovalReply(
  p: ImClosedLoopPayload,
): { handled: boolean; reply?: string } {
  if (!p.connectorId) return { handled: false };
  const conversationId = currentMappedConversation(p.connectorId, p.fromUser);
  if (!conversationId) return { handled: false };
  const approval = findImApproval(
    p.userId,
    p.connectorId,
    conversationId,
    p.senderId,
    p.replyTo,
  );
  if (!approval) {
    if (parseImApprovalReply(p.text, false)) {
      const recent = db.prepare(
        `SELECT id FROM im_approval
         WHERE user_id = ? AND connector_id = ? AND conversation_id = ?
           AND sender_id = ? AND reply_to = ? AND status <> 'pending'
           AND updated_at >= ?
         ORDER BY updated_at DESC LIMIT 1`,
      ).get(
        p.userId,
        p.connectorId,
        conversationId,
        p.senderId,
        p.replyTo,
        now() - IM_APPROVAL_TTL_MS,
      );
      if (recent) {
        return {
          handled: true,
          reply: '该审批已处理或已失效，不能重复回复。',
        };
      }
    }
    return { handled: false };
  }
  if (approval.expiresAt && approval.expiresAt <= now()) {
    resolveToolResult(
      approval.taskId,
      approval.callId,
      approvalTerminalResult(approval, 'expired'),
    );
    updateImApproval(approval.id, { status: 'expired' });
    return {
      handled: true,
      reply: '审批已过期，本次操作已取消。',
    };
  }

  if (approval.kind === 'tool_auth' || approval.kind === 'path_auth') {
    const decision = parseImApprovalReply(p.text, false);
    if (!decision) {
      return {
        handled: true,
        reply: '当前有待处理的授权请求，请回复“同意”或“拒绝”。',
      };
    }
    const result = approval.kind === 'tool_auth'
      ? JSON.stringify({ decision: decision === 'approve' ? 'allow' : 'deny' })
      : JSON.stringify({ decision: decision === 'approve' ? 'once' : 'deny' });
    resolveToolResult(approval.taskId, approval.callId, result);
    updateImApproval(approval.id, { status: decision === 'approve' ? 'approved' : 'rejected' });
    return {
      handled: true,
      reply: decision === 'approve' ? '已批准，任务继续执行。' : '已拒绝，本次操作不会执行。',
    };
  }

  if (approval.kind === 'ask_user') {
    if (!p.text.trim() || p.text.trim().startsWith('/')) return { handled: false };
    resolveToolResult(approval.taskId, approval.callId, p.text.trim());
    updateImApproval(approval.id, { status: 'answered' });
    return { handled: true, reply: '回答已提交，任务继续执行。' };
  }

  const state = approval.payload.state as ImConfirmState | undefined;
  if (!state) {
    updateImApproval(approval.id, { status: 'cancelled' });
    resolveToolResult(approval.taskId, approval.callId, JSON.stringify({
      cancelled: true,
      title: String(approval.payload.title || '用户确认'),
      answers: [],
      summary: 'IM 确认状态不可用，已取消。',
    }));
    return { handled: true, reply: '确认状态不可用，已取消本次操作。' };
  }
  const advanced = advanceImConfirm(state, p.text);
  if (!advanced.done && advanced.state) {
    updateImApproval(approval.id, {
      payload: { ...approval.payload, state: advanced.state },
    });
    return { handled: true, reply: advanced.nextPrompt || renderConfirmPage(advanced.state) };
  }
  resolveToolResult(approval.taskId, approval.callId, advanced.result || JSON.stringify({
    cancelled: true,
    title: state.title,
    answers: state.answers,
  }));
  updateImApproval(approval.id, { status: 'answered' });
  return { handled: true, reply: '确认结果已提交，任务继续执行。' };
}

async function sendImTaskTerminalResult(
  p: ImClosedLoopPayload,
  conversationId: string,
  event: Record<string, unknown>,
  taskId: string,
): Promise<void> {
  if (event.type === 'task:completed') {
    const reply = readLastAssistantReply(conversationId) || '（助手未返回有效内容）';
    if (!p.connectorId || !p.replyTo) return;
    await queueImTaskCompletionDelivery({
      userId: p.userId,
      connectorId: p.connectorId,
      recipient: p.replyTo,
      receiveIdType: p.receiveIdType,
      conversationId,
      taskId,
      text: reply,
    });
  } else if (event.type === 'task:error') {
    queueImReply(p, `处理失败：${event.error || '未知错误'}`);
  }
}

function deliverImTaskResult(p: ImClosedLoopPayload, conversationId: string, taskId: string): void {
  subscribe(taskId, 0, (event) => {
    if (event.type === 'task:completed' || event.type === 'task:error' || event.type === 'task:aborted') {
      const delivery = sendImTaskTerminalResult(
        p,
        conversationId,
        event as unknown as Record<string, unknown>,
        taskId,
      );
      activeResultDeliveries.set(conversationId, delivery);
      void delivery.finally(() => {
        if (activeResultDeliveries.get(conversationId) === delivery) {
          activeResultDeliveries.delete(conversationId);
        }
        drainImQueue(conversationId);
      });
    }
  });
}

function drainImQueue(conversationId: string): void {
  const row = takeNextPendingMessage(conversationId);
  if (!row) return;
  let payload: ImClosedLoopPayload;
  try {
    payload = JSON.parse(row.payload_json) as ImClosedLoopPayload;
  } catch {
    finishPendingMessage(row.id, 'failed');
    drainImQueue(conversationId);
    return;
  }
  try {
    const profile = payload.connectorId
      ? ensureImBotProfile(payload.userId, payload.connectorId)
      : null;
    if (!profile) throw new Error('机器人配置不存在');
    const title = payload.text.length > 24 ? `${payload.text.slice(0, 24)}…` : payload.text;
    const resolved = resolveImConversationForInbound(
      payload.connectorId!,
      payload.fromUser,
      payload.userId,
      title,
      profile,
    );
    const taskId = createImTaskForResolved(payload, resolved, false);
    finishPendingMessage(row.id, 'running', taskId);
    subscribe(taskId, 0, (event) => {
      if (event.type === 'task:completed' || event.type === 'task:error' || event.type === 'task:aborted') {
        void sendImTaskTerminalResult(
          payload,
          resolved.conversationId,
          event as unknown as Record<string, unknown>,
          taskId,
        )
          .finally(() => {
            finishPendingMessage(row.id, event.type === 'task:completed' ? 'done' : 'failed', taskId);
            drainImQueue(resolved.conversationId);
          });
      }
    });
  } catch (error) {
    finishPendingMessage(row.id, 'failed');
    queueImReply(payload, `排队任务未能执行：${error instanceof Error ? error.message : String(error)}`);
    drainImQueue(conversationId);
  }
}

function parseImPairCommand(text: string): { code: string; confirmed: boolean } | null {
  const match = /^\/pair(?:\s+([A-Z2-9]{6,20}))?(?:\s+(confirm|确认))?\s*$/i.exec(
    String(text || '').trim(),
  );
  if (!match) return null;
  return {
    code: String(match[1] || '').toUpperCase(),
    confirmed: !!match[2],
  };
}

function commandNotice(command: ImCommandResult): {
  ok: true;
  kind: 'notice';
  conversationId: string;
  reply: string;
  card?: Record<string, any>;
} {
  return {
    ok: true,
    kind: 'notice',
    conversationId: '',
    reply: command.reply,
    card: command.card,
  };
}

/**
 * 闭环与桥接同步通道共用的前置段：去重 → 落库 → 建/复会话 → 建任务。
 * 单一实现收口（判据：同一语义只能有一处实现）——dedupe/落库逻辑在此，
 * runImClosedLoop 与 runWechatPersonalBridge 都从这里起步。
 */
function startImTask(
  p: ImClosedLoopPayload,
):
  | { ok: true; kind: 'task'; conversationId: string; taskId: string }
  | { ok: true; kind: 'goal'; conversationId: string; goalId: string; objective: string }
  | { ok: true; kind: 'approval'; reply: string }
  | { ok: true; kind: 'notice'; conversationId: string; reply: string; card?: Record<string, any> }
  | { ok: false; reason: string } {
  const inboundExists = () => !!db.prepare(
    'SELECT id FROM im_inbound_event WHERE connector_id = ? AND provider = ? AND external_id = ?',
  ).get(p.connectorId || null, p.provider, p.externalId);
  const recordInbound = () => {
    if (inboundExists()) return;
    db.prepare(
      `INSERT INTO im_inbound_event
        (id, connector_id, provider, external_id, from_user, to_user, content, file_json, raw_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uuid(),
      p.connectorId || null,
      p.provider,
      p.externalId,
      p.fromUser,
      p.toUser,
      p.text,
      p.attachments?.length ? JSON.stringify(p.attachments) : null,
      p.rawJson,
      now(),
    );
  };

  let profile: ImBotProfile | null = null;
  let connectorConfig: Record<string, any> = {};
  if (p.connectorId) {
    const connector = db.prepare(
      'SELECT * FROM im_connector WHERE id = ? AND user_id = ?',
    ).get(p.connectorId, p.userId) as any;
    if (!connector || !connector.enabled) {
      return { ok: false, reason: 'connector_disabled' };
    }
    try {
      connectorConfig = connector ? readImConnectorConfig(connector) : {};
    } catch {
      connectorConfig = {};
    }
    profile = ensureImBotProfile(p.userId, p.connectorId);
  }

  if (inboundExists()) return { ok: false, reason: 'duplicate' };

  const pairCommand = parseImPairCommand(p.text);
  if (pairCommand && p.connectorId) {
    const paired = consumeImPairingCode({
      userId: p.userId,
      connectorId: p.connectorId,
      senderId: p.senderId,
      chatId: p.isGroup ? p.replyTo : p.fromUser,
      isGroup: p.isGroup,
      code: pairCommand.code,
      confirmed: pairCommand.confirmed,
    });
    recordInbound();
    return {
      ok: true,
      kind: 'notice',
      conversationId: '',
      reply: paired.reply,
    };
  }

  let accessPolicy: ReturnType<typeof ensureImAccessPolicy> | null = null;
  if (p.connectorId && profile) {
    accessPolicy = ensureImAccessPolicy(p.userId, p.connectorId);
    const decision = evaluateImAccess(accessPolicy, {
      senderId: p.senderId,
      chatId: p.isGroup ? p.replyTo : p.fromUser,
      isGroup: p.isGroup,
      mentioned: p.mentioned,
    });
    if (!decision.allowed) {
      recordImAccessDenied({
        userId: p.userId,
        connectorId: p.connectorId,
        senderId: p.senderId,
        chatId: p.isGroup ? p.replyTo : p.fromUser,
        reason: decision.reason,
      });
      return { ok: false, reason: 'access_denied' };
    }
  }

  if (inboundExists()) return { ok: false, reason: 'duplicate' };

  const approval = handleImGoalApprovalCommand({
    userId: p.userId,
    connectorId: p.connectorId,
    provider: p.provider,
    fromUser: p.fromUser,
    text: p.text,
  });
  if (approval.handled) {
    recordInbound();
    return { ok: true, kind: 'approval', reply: approval.reply };
  }

  const mappedConversationId = p.connectorId
    ? currentMappedConversation(p.connectorId, p.fromUser)
    : null;

  const parsedCommand = parseImCommand(p.text);
  if (parsedCommand && parsedCommand.name !== 'unknown') {
    if (parsedCommand.name === 'new') {
      if (!accessPolicy || !isImCommandAllowed(accessPolicy, 'new')) {
        if (p.connectorId) {
          recordImAccessDenied({
            userId: p.userId,
            connectorId: p.connectorId,
            senderId: p.senderId,
            chatId: p.isGroup ? p.replyTo : p.fromUser,
            reason: 'command_denied:new',
          });
        }
        recordInbound();
        return commandNotice(executeImCommand({
          userId: p.userId,
          connectorId: p.connectorId || p.provider,
          provider: p.provider,
          externalUser: p.fromUser,
          senderId: p.senderId,
          isGroup: p.isGroup,
          text: p.text,
          policy: accessPolicy || { allowedCommands: [] },
          clientMsgId: p.externalId,
        }));
      }
      recordInbound();
      const title = parsedCommand.args || `IM 会话 ${new Date().toLocaleDateString('zh-CN')}`;
      if (!p.connectorId || !profile) return { ok: false, reason: 'bot_profile_invalid' };
      let resolved: ImConversationResolution;
      try {
        resolved = resolveImConversationForInbound(
          p.connectorId,
          p.fromUser,
          p.userId,
          title,
          profile,
          true,
        );
      } catch (e: any) {
        return { ok: false, reason: e?.code || 'bot_profile_invalid' };
      }
      return {
        ok: true,
        kind: 'notice',
        conversationId: resolved.conversationId,
        reply: `已新建会话：${title}`,
      };
    }
    if (!accessPolicy || !isImCommandAllowed(accessPolicy, parsedCommand.name)) {
      if (p.connectorId) {
        recordImAccessDenied({
          userId: p.userId,
          connectorId: p.connectorId,
          senderId: p.senderId,
          chatId: p.isGroup ? p.replyTo : p.fromUser,
          reason: `command_denied:${parsedCommand.name}`,
        });
      }
    }
    const command = executeImCommand({
      userId: p.userId,
      connectorId: p.connectorId || p.provider,
      provider: p.provider,
      externalUser: p.fromUser,
      senderId: p.senderId,
      isGroup: p.isGroup,
      text: p.text,
      policy: accessPolicy || { allowedCommands: [] },
      clientMsgId: p.externalId,
    });
    recordInbound();
    return commandNotice(command);
  }

  const approvalReply = handleImApprovalReply(p);
  if (approvalReply.handled) {
    recordInbound();
    return {
      ok: true,
      kind: 'notice',
      conversationId: mappedConversationId || '',
      reply: approvalReply.reply || '审批结果已提交。',
    };
  }

  const goalRoute = resolveImGoalRoute(p.text, connectorConfig);
  if (goalRoute) {
    let execution: ImBotExecution | null = null;
    try {
      execution = profile
        ? resolveImBotExecution(p.userId, profile)
        : (() => {
          const model = getDefaultModel(p.userId);
          return model ? {
            mode: 'office',
            agentId: 'a_default_assistant',
            platformId: model.platformId,
            modelId: model.modelId,
            reasoningEffort: 'auto' as const,
            spaceId: null,
            permissionMode: 'readonly' as const,
            pathGuard: 'ask' as const,
          } : null;
        })();
    } catch (e: any) {
      return { ok: false, reason: e?.code || 'bot_profile_invalid' };
    }
    if (!execution) return { ok: false, reason: 'no_default_model' };
    const goal = createImGoalFromMessage({
      userId: p.userId,
      connectorId: p.connectorId,
      provider: p.provider,
      externalId: p.externalId,
      fromUser: p.fromUser,
      objective: goalRoute.objective,
      platformId: execution.platformId,
      modelId: execution.modelId,
      mode: execution.mode,
      agentId: execution.agentId,
      spaceId: execution.spaceId,
      permissionMode: execution.permissionMode,
      goalTemplateId: goalRoute.templateId,
      routeSource: goalRoute.source,
      ruleId: goalRoute.ruleId,
      ruleName: goalRoute.ruleName,
      replyTo: p.replyTo,
      receiveIdType: p.receiveIdType,
    });
    if (!goal.ok) return { ok: false, reason: goal.reason };
    recordInbound();
    return {
      ok: true,
      kind: 'goal',
      conversationId: goal.conversationId,
      goalId: goal.goalId,
      objective: goal.objective,
    };
  }

  if (parsedCommand?.name === 'unknown') {
    recordInbound();
    return {
      ok: true,
      kind: 'notice',
      conversationId: mappedConversationId || '',
      reply: '未知命令。发送 /help 查看可用命令。',
    };
  }

  // 去重：同一消息事件只处理一次（平台可能重投）
  if (inboundExists()) return { ok: false, reason: 'duplicate' };
  recordInbound();

  const title = p.text.length > 24 ? p.text.slice(0, 24) + '…' : p.text;
  const fallbackModel = profile ? null : getDefaultModel(p.userId);
  if (!profile && !fallbackModel) return { ok: false, reason: 'no_default_model' };
  let resolved: ImConversationResolution;
  try {
    resolved = profile
      ? resolveImConversationForInbound(
          p.connectorId || p.provider,
          p.fromUser,
          p.userId,
          title,
          profile,
        )
      : (() => {
        const convId = uuid();
        const ts = now();
        db.prepare(
          `INSERT INTO conversation (
             id, user_id, title, agent_id, platform_id, model_id, space_id,
             mcp_servers_json, skill_ids_json, system_prompt, pinned, permission_mode, mode, created_at, updated_at
           ) VALUES (?, ?, ?, 'a_default_assistant', ?, ?, NULL, '[]', '[]', NULL, 0, 'readonly', 'office', ?, ?)`,
        ).run(
          convId,
          p.userId,
          title,
          fallbackModel!.platformId,
          fallbackModel!.modelId,
          ts,
          ts,
        );
        if (p.connectorId) {
          bindImSession(p.connectorId, p.fromUser, convId, p.userId);
        } else {
          db.prepare(
            `INSERT INTO im_conversation_map (connector_id, external_user, conversation_id, created_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(connector_id, external_user)
             DO UPDATE SET conversation_id = excluded.conversation_id, created_at = excluded.created_at`,
          ).run(p.provider, p.fromUser, convId, ts);
        }
        return {
          conversationId: convId,
          execution: {
            mode: 'office',
            agentId: 'a_default_assistant',
            platformId: fallbackModel!.platformId,
            modelId: fallbackModel!.modelId,
            reasoningEffort: 'auto' as const,
            spaceId: null,
            permissionMode: 'readonly' as const,
            pathGuard: 'ask' as const,
          },
        };
      })();
  } catch (e: any) {
    return { ok: false, reason: e?.code || 'bot_profile_invalid' };
  }

  const runningTaskId = findRunningTaskId(resolved.conversationId, p.userId);
  const inboundAction = decideImInboundAction(profile?.messagePolicy || 'queue', !!runningTaskId);
  if (runningTaskId && inboundAction === 'steer') {
    const injected = injectUserMessage(resolved.conversationId, p.text, p.userId);
    if (injected.status === 'injected') {
      return {
        ok: true,
        kind: 'notice',
        conversationId: resolved.conversationId,
        reply: '已并入当前任务，将在下一次工具边界后生效。',
      };
    }
  }
  if (runningTaskId && inboundAction === 'queue') {
    enqueueImPendingMessage(p, resolved.conversationId);
    watchTaskForQueueDrain(runningTaskId, resolved.conversationId);
    return {
      ok: true,
      kind: 'notice',
      conversationId: resolved.conversationId,
      reply: '已排队，将在当前任务完成后继续处理。',
    };
  }

  try {
    const taskId = createImTaskForResolved(p, resolved);
    return { ok: true, kind: 'task', conversationId: resolved.conversationId, taskId };
  } catch (e: any) {
    // 会话被归档/删除（用户手动收起来的 IM 会话）时不应再触发任务，也不该 500 掉整条 IM 链路
    const msg = String(e?.message || '');
    logger.warn(`[im] 跳过任务创建（会话不可用）conv=${resolved.conversationId}: ${msg}`);
    return { ok: false, reason: msg.startsWith('CONVERSATION_') ? 'conversation_unavailable' : 'create_task_failed' };
  }
}

/** 桥接同步通道等待 AI 回复的上限（OpenClaw 桥接插件侧同口径超时） */
export const IM_BRIDGE_REPLY_TIMEOUT_MS = 110_000;

/**
 * 个人微信桥接同步通道：OpenClaw 桥接插件把微信消息 POST 进来，
 * 本函数同步等待 AI 任务完成并返回回复文本（由插件经宿主回发到微信）。
 * 复用与 webhook 入站完全相同的去重/落库/会话逻辑。
 */
export async function runWechatPersonalBridge(
  connectorId: string,
  userId: string,
  body: unknown,
): Promise<{ ok: true; reply: string } | { ok: false; error: string; reason?: string }> {
  const prepared = await prepareWechatPersonalInbound(connectorId, userId, body);
  if (!prepared.payload) {
    return {
      ok: false,
      error: prepared.reason || 'empty_or_non_text',
      reason: prepared.reason || 'empty_or_non_text',
    };
  }
  const payload = prepared.payload;
  const started = startImTask(payload);
  if (!started.ok) {
    return { ok: false, error: started.reason, reason: started.reason };
  }
  if (started.kind === 'goal') {
    return { ok: true, reply: `目标已创建：${started.objective}` };
  }
  if (started.kind === 'approval') {
    return { ok: true, reply: started.reply };
  }
  if (started.kind === 'notice') {
    return { ok: true, reply: started.reply };
  }

  // 等 AI 任务结束（completed/error），超时给明确错误而不是挂死插件的 hook
  const reply = await new Promise<{ reply: string } | null>((resolve) => {
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(null);
    }, IM_BRIDGE_REPLY_TIMEOUT_MS);
    const unsubscribe = subscribe(started.taskId, 0, (event) => {
      if (event.type === 'task:completed') {
        clearTimeout(timer);
        unsubscribe();
        const reply = readLastAssistantReply(started.conversationId) || '（助手未返回有效内容）';
        resolve({ reply });
      } else if (event.type === 'task:error') {
        clearTimeout(timer);
        unsubscribe();
        const reply = `处理失败：${(event as any).error || '未知错误'}`;
        resolve({ reply });
      }
    });
  });
  if (!reply) {
    return { ok: false, error: 'reply_timeout', reason: 'reply_timeout' };
  }
  return { ok: true, reply: reply.reply };
}

/** 通用 IM 闭环：去重 → 落库 → 建/复会话 → 跑任务 → 回结果。飞书 / 企业微信共用。 */
function runImClosedLoop(p: ImClosedLoopPayload): { handled: boolean; reason?: string } {
  if (!p.externalId || !p.text || !p.fromUser) {
    return { handled: false, reason: 'empty_or_non_text' };
  }

  const started = startImTask(p);
  if (!started.ok) {
    if (['model_not_found', 'no_default_model', 'agent_unavailable', 'invalid_mode', 'space_not_found'].includes(started.reason)) {
      queueImReply(p, '机器人执行配置不可用，请在言智「IM 机器人」中检查模式、智能体、模型和工作区。');
      return { handled: true, reason: started.reason };
    }
    return { handled: false, reason: started.reason };
  }
  if (started.kind === 'goal') {
    queueImReply(p, `目标已创建并开始执行：${started.objective}`);
    return { handled: true };
  }
  if (started.kind === 'approval') {
    queueImReply(p, started.reply);
    return { handled: true };
  }
  if (started.kind === 'notice') {
    queueImReply(p, started.reply, started.card);
    return { handled: true };
  }
  const { conversationId, taskId } = started;

  deliverImTaskResult(p, conversationId, taskId);

  return { handled: true };
}

/**
 * 处理飞书入站消息，驱动「收消息 → 跑任务 → 回结果」闭环。
 * 返回 handled 标记；重复事件 / 空文本 / 无默认模型时跳过。
 */
export async function handleImInbound(
  connectorId: string | undefined,
  userId: string,
  provider: string,
  body: unknown,
): Promise<{ handled: boolean; reason?: string }> {
  if (provider !== 'feishu') return { handled: false, reason: 'unsupported_provider' };

  const parsed = parseFeishuInbound(body);
  if (!parsed.messageId || (!parsed.text && !parsed.attachments.length) || !parsed.openId) {
    return { handled: false, reason: 'empty_or_non_text' };
  }
  if (connectorId && db.prepare(
    'SELECT id FROM im_inbound_event WHERE connector_id = ? AND provider = ? AND external_id = ?',
  ).get(connectorId, 'feishu', parsed.messageId)) {
    return { handled: false, reason: 'duplicate' };
  }

  // 回发目标：单聊回 open_id，群聊回 chat_id
  const replyTo = parsed.chatType === 'group' && parsed.chatId ? parsed.chatId : parsed.openId;
  const receiveIdType = parsed.chatType === 'group' && parsed.chatId ? 'chat_id' : 'open_id';
  let attachments: StoredImAttachment[] = [];
  if (parsed.attachments.length) {
    if (!connectorId || !parsed.platformMessageId) {
      return { handled: false, reason: 'connector_or_message_missing' };
    }
    const connector = db.prepare(
      'SELECT enabled FROM im_connector WHERE id = ? AND user_id = ?',
    ).get(connectorId, userId) as { enabled?: number } | undefined;
    if (!connector?.enabled) return { handled: false, reason: 'connector_disabled' };
    const accessPolicy = ensureImAccessPolicy(userId, connectorId);
    const access = evaluateImAccess(accessPolicy, {
      senderId: parsed.openId,
      chatId: parsed.chatId,
      isGroup: parsed.chatType === 'group',
      mentioned: parsed.mentioned,
    });
    if (!access.allowed) {
      recordImAccessDenied({
        userId,
        connectorId,
        senderId: parsed.openId,
        chatId: parsed.chatId,
        reason: access.reason,
      });
      return { handled: false, reason: 'access_denied' };
    }
    try {
      attachments = await downloadFeishuImAttachments({
        userId,
        connectorId,
        platformMessageId: parsed.platformMessageId,
        attachments: parsed.attachments,
      });
    } catch (error) {
      logger.error('[im] 飞书附件下载失败:', error);
      enqueueImOutboxText({
        userId,
        connectorId,
        recipient: replyTo,
        receiveIdType,
        text: '附件下载失败，请稍后重试或重新发送。',
      });
      return { handled: true, reason: 'attachment_download_failed' };
    }
  }
  const text = appendImAttachmentsToText(parsed.text, attachments);

  return runImClosedLoop({
    connectorId,
    userId,
    provider: 'feishu',
    externalId: parsed.messageId,
    text,
    senderId: parsed.openId,
    // 群聊共享会话：用 chatId 作归并键（对齐钉钉用 openConversationId），
    // 否则同群每个成员各占一条会话、彼此看不到上下文。单聊仍回 openId。
    fromUser: parsed.chatType === 'group' && parsed.chatId ? parsed.chatId : parsed.openId,
    toUser: parsed.chatId,
    isGroup: parsed.chatType === 'group',
    mentioned: parsed.mentioned,
    replyTo,
    receiveIdType,
    rawJson: JSON.stringify(body || {}),
    attachments,
  });
}

/** 企业微信解密后的内层 XML 结构 */
export interface ParsedWechatInbound {
  messageId: string;
  msgType: string;
  text: string;
  fromUser: string;
  toUser: string;
  agentId: string;
  mediaId: string;
  fileName: string;
}

/** 解析企业微信解密后的消息 XML，提取文本 / 发送者 / 消息 ID */
export function parseWechatInbound(xml: string): ParsedWechatInbound {
  const msgType = xmlTag(xml, 'MsgType');
  const content = msgType === 'text' ? xmlTag(xml, 'Content') : '';
  return {
    messageId: xmlTag(xml, 'MsgId') || xmlTag(xml, 'Event') || '',
    msgType,
    text: content.trim(),
    fromUser: xmlTag(xml, 'FromUserName'),
    toUser: xmlTag(xml, 'ToUserName'),
    agentId: xmlTag(xml, 'AgentID'),
    mediaId: xmlTag(xml, 'MediaId'),
    fileName: xmlTag(xml, 'FileName'),
  };
}

/** 处理企业微信入站（解密 + 解析后调用） */
export async function handleWechatInbound(
  connectorId: string | undefined,
  userId: string,
  parsed: ParsedWechatInbound,
): Promise<{ handled: boolean; reason?: string }> {
  const kind = parsed.msgType === 'image' ? 'image' : parsed.msgType === 'file' ? 'file' : null;
  if ((!parsed.text && !(kind && parsed.mediaId)) || !parsed.fromUser) {
    return { handled: false, reason: 'non_text_or_empty' };
  }
  let attachments: StoredImAttachment[] = [];
  if (kind && parsed.mediaId) {
    if (!connectorId || !parsed.messageId) return { handled: false, reason: 'connector_or_message_missing' };
    const accessPolicy = ensureImAccessPolicy(userId, connectorId);
    const access = evaluateImAccess(accessPolicy, {
      senderId: parsed.fromUser,
      chatId: parsed.fromUser,
      isGroup: false,
      mentioned: false,
    });
    if (!access.allowed) {
      recordImAccessDenied({
        userId,
        connectorId,
        senderId: parsed.fromUser,
        chatId: parsed.fromUser,
        reason: access.reason,
      });
      return { handled: false, reason: 'access_denied' };
    }
    try {
      attachments = [await downloadWecomImAttachment({
        userId,
        connectorId,
        messageId: parsed.messageId,
        mediaId: parsed.mediaId,
        kind,
        name: parsed.fileName,
      })];
    } catch (error) {
      logger.error('[im] 企业微信附件下载失败:', error);
      enqueueImOutboxText({
        userId,
        connectorId,
        recipient: parsed.fromUser,
        text: '附件下载失败，请稍后重试或重新发送。',
      });
      return { handled: true, reason: 'attachment_download_failed' };
    }
  }
  return runImClosedLoop({
    connectorId,
    userId,
    provider: 'wechat',
    externalId: parsed.messageId,
    text: appendImAttachmentsToText(parsed.text, attachments),
    senderId: parsed.fromUser,
    fromUser: parsed.fromUser,
    toUser: parsed.toUser,
    isGroup: false,
    mentioned: false,
    replyTo: parsed.fromUser,
    rawJson: JSON.stringify(parsed),
    attachments,
  });
}

/** 简易 XML 取值：兼容 CDATA，不引入外部解析依赖 */
function xmlTag(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`);
  const m = xml.match(re);
  return m ? m[1] : '';
}

// ============================================================
// 个人微信（ClawBot）入站：JSON webhook → 同一闭环
// ============================================================

/**
 * 解析个人微信 ClawBot webhook（JSON）。
 * 契约（适配层需按此字段推送）：{ messageId, text, fromUser }，兼容常见别名。
 */
export function parseWechatPersonalInbound(body: any): {
  messageId: string;
  text: string;
  fromUser: string;
  mediaPath: string;
  mediaData: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'file';
} {
  const text =
    typeof body?.text === 'string'
      ? body.text
      : typeof body?.content === 'string'
        ? body.content
        : '';
  const mediaPath = String(body?.mediaPath || body?.filePath || body?.media?.path || '');
  const mediaData = String(body?.mediaData || body?.media?.data || body?.fileData || '');
  const fileName = String(body?.fileName || body?.media?.name || body?.file?.name || '');
  const mimeType = String(body?.mimeType || body?.media?.mimeType || body?.file?.mimeType || '');
  const kind = body?.kind === 'image'
    || String(body?.msgType || body?.type || '').toLowerCase() === 'image'
    || mimeType.startsWith('image/')
    ? 'image'
    : 'file';
  return {
    messageId: String(body?.messageId || body?.msgId || body?.id || ''),
    text: text.trim(),
    fromUser: String(body?.fromUser || body?.from || body?.sender || body?.openId || ''),
    mediaPath,
    mediaData,
    fileName,
    mimeType,
    kind,
  };
}

async function prepareWechatPersonalInbound(
  connectorId: string,
  userId: string,
  body: unknown,
): Promise<{ payload?: ImClosedLoopPayload; reason?: string }> {
  const parsed = parseWechatPersonalInbound(body);
  const hasAttachment = !!(parsed.mediaPath || parsed.mediaData);
  if (!parsed.messageId || (!parsed.text && !hasAttachment) || !parsed.fromUser) {
    return { reason: 'empty_or_non_text' };
  }
  let attachments: StoredImAttachment[] = [];
  if (hasAttachment) {
    const accessPolicy = ensureImAccessPolicy(userId, connectorId);
    const access = evaluateImAccess(accessPolicy, {
      senderId: parsed.fromUser,
      chatId: parsed.fromUser,
      isGroup: false,
      mentioned: false,
    });
    if (!access.allowed) {
      recordImAccessDenied({
        userId,
        connectorId,
        senderId: parsed.fromUser,
        chatId: parsed.fromUser,
        reason: access.reason,
      });
      return { reason: 'access_denied' };
    }
    try {
      const file = await resolveFile({
        name: parsed.fileName,
        path: parsed.mediaPath || undefined,
        data: parsed.mediaData || undefined,
        mimeType: parsed.mimeType || undefined,
        kind: parsed.kind,
      });
      attachments = [await storeImAttachment({
        userId,
        connectorId,
        messageId: parsed.messageId,
        index: 0,
        descriptor: { kind: file.kind, key: parsed.messageId, name: file.name },
        bytes: file.buffer,
        mimeType: parsed.mimeType,
        fileName: file.name,
      })];
    } catch (error) {
      logger.error('[im] 个人微信附件失败:', error);
      enqueueImOutboxText({
        userId,
        connectorId,
        recipient: parsed.fromUser,
        text: '附件处理失败，请稍后重试或重新发送。',
      });
      return { reason: 'attachment_failed' };
    }
  }
  return {
    payload: {
      connectorId,
      userId,
      provider: 'wechat-personal',
      externalId: parsed.messageId,
      text: appendImAttachmentsToText(parsed.text, attachments),
      senderId: parsed.fromUser,
      fromUser: parsed.fromUser,
      toUser: parsed.fromUser,
      isGroup: false,
      mentioned: false,
      replyTo: parsed.fromUser,
      rawJson: JSON.stringify(body || {}),
      attachments,
    },
  };
}

/** 处理个人微信 ClawBot 入站 */
export async function handleWechatPersonalInbound(
  connectorId: string | undefined,
  userId: string,
  body: unknown,
): Promise<{ handled: boolean; reason?: string }> {
  if (!connectorId) return { handled: false, reason: 'connector_missing' };
  const prepared = await prepareWechatPersonalInbound(connectorId, userId, body);
  if (!prepared.payload) return { handled: false, reason: prepared.reason };
  return runImClosedLoop(prepared.payload);
}

// ============================================================
// 钉钉入站（Stream 模式回调数据）：同一闭环
// ============================================================

/** 钉钉机器人回调消息体（Stream data 反序列化后，仅列出用到的字段） */
export interface ParsedDingtalkInbound {
  messageId: string;
  msgtype: string;
  text: string;
  conversationType: string;
  isInAtList: boolean;
  senderStaffId: string;
  senderId: string;
  openConversationId: string;
  conversationId: string;
  conversationTitle: string;
  downloadCode: string;
  fileName: string;
  mimeType: string;
}

/** 解析钉钉机器人消息，提取消息 ID / 文本 / 会话信息 */
export function parseDingtalkInbound(data: any): ParsedDingtalkInbound {
  const text =
    typeof data?.text?.content === 'string' ? data.text.content : '';
  const content = data?.content && typeof data.content === 'object' ? data.content : {};
  return {
    messageId: String(data?.msgId || ''),
    msgtype: String(data?.msgtype || 'text'),
    text,
    conversationType: String(data?.conversationType || '1'),
    isInAtList: data?.isInAtList === true || data?.isInAtList === 1,
    senderStaffId: String(data?.senderStaffId || ''),
    senderId: String(data?.senderId || ''),
    openConversationId: String(data?.openConversationId || ''),
    conversationId: String(data?.conversationId || ''),
    conversationTitle: String(data?.conversationTitle || ''),
    downloadCode: String(content.downloadCode || data?.downloadCode || ''),
    fileName: String(content.fileName || content.name || data?.fileName || ''),
    mimeType: String(content.mimeType || content.fileType || ''),
  };
}

/**
 * 处理钉钉入站（Stream 模式推送）。
 * 单聊按发送人建会话（fromUser=userid），群聊按群建会话（fromUser=openConversationId）。
 */
export async function handleDingtalkInbound(
  connectorId: string | undefined,
  userId: string,
  data: unknown,
): Promise<{ handled: boolean; reason?: string }> {
  const parsed = parseDingtalkInbound(data);
  const attachmentKind = parsed.msgtype === 'picture'
    ? 'image'
    : parsed.msgtype === 'file' ? 'file' : null;
  if (!parsed.messageId || (!parsed.text.trim() && !(attachmentKind && parsed.downloadCode))) {
    return { handled: false, reason: 'non_text_or_empty' };
  }
  const isGroup = parsed.conversationType === '2';
  const sender = parsed.senderStaffId || parsed.senderId;
  if (!sender) return { handled: false, reason: 'empty_or_non_text' };

  // 群聊文本常带 @机器人 前缀，剥掉首个 @提及
  let text = parsed.text.trim();
  if (isGroup) text = text.replace(/^@\S+\s+/, '').trim() || parsed.text.trim();

  // 回发目标：群聊回 openConversationId（sendDingtalk 按 cid 前缀识别走群聊接口），单聊回 userid
  const fromUser = isGroup
    ? (parsed.openConversationId || parsed.conversationId)
    : sender;
  if (!fromUser) return { handled: false, reason: 'empty_or_non_text' };

  let attachments: StoredImAttachment[] = [];
  if (attachmentKind && parsed.downloadCode) {
    if (!connectorId) return { handled: false, reason: 'connector_missing' };
    const accessPolicy = ensureImAccessPolicy(userId, connectorId);
    const access = evaluateImAccess(accessPolicy, {
      senderId: sender,
      chatId: fromUser,
      isGroup,
      mentioned: isGroup && (parsed.isInAtList || /^@\S+/.test(parsed.text.trim())),
    });
    if (!access.allowed) {
      recordImAccessDenied({
        userId,
        connectorId,
        senderId: sender,
        chatId: fromUser,
        reason: access.reason,
      });
      return { handled: false, reason: 'access_denied' };
    }
    try {
      attachments = [await downloadDingtalkImAttachment({
        userId,
        connectorId,
        messageId: parsed.messageId,
        downloadCode: parsed.downloadCode,
        kind: attachmentKind,
        name: parsed.fileName,
      })];
    } catch (error) {
      logger.error('[im] 钉钉附件下载失败:', error);
      enqueueImOutboxText({
        userId,
        connectorId,
        recipient: fromUser,
        text: '附件下载失败，请稍后重试或重新发送。',
      });
      return { handled: true, reason: 'attachment_download_failed' };
    }
  }

  return runImClosedLoop({
    connectorId,
    userId,
    provider: 'dingtalk',
    externalId: parsed.messageId,
    text: appendImAttachmentsToText(text, attachments),
    senderId: sender,
    fromUser,
    toUser: isGroup ? fromUser : sender,
    isGroup,
    mentioned: isGroup && (parsed.isInAtList || /^@\S+/.test(parsed.text.trim())),
    replyTo: fromUser,
    rawJson: JSON.stringify(data || {}),
    attachments,
  });
}
