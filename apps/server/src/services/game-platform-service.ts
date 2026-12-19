import { randomUUID } from 'node:crypto';
import {
  GAME_PLATFORM_IDS,
  isGamePlatformId,
  type GameAdPlacement,
  type GamePlatformAuthMode,
  type GamePlatformConnection,
  type GamePlatformConnectionStatus,
  type GamePlatformId,
  type GamePlatformResource,
  type GamePlatformResourceType,
  type GameProjectTarget,
  type GameTargetId,
} from '@yan-zhi/shared';
import { db } from '../db.js';
import { decrypt, encrypt } from '../utils/crypto.js';
import { GameStoreError, getGameProject } from './game-project-store.js';
import {
  listGameProjectTargets,
  patchGameProjectTarget,
} from './game-target-service.js';

const PLATFORM_LABELS: Record<GamePlatformId, string> = {
  wechat: '微信小游戏',
  alipay: '支付宝小游戏',
  steam: 'Steamworks',
};

const AUTH_MODES: readonly GamePlatformAuthMode[] = ['browser-session', 'official-cli', 'api-token', 'manual'];
const CONNECTION_STATUSES: readonly GamePlatformConnectionStatus[] = [
  'connected', 'pending-login', 'needs-verification', 'error', 'disconnected',
];
const RESOURCE_TYPES: readonly GamePlatformResourceType[] = [
  'minigame', 'app', 'depot', 'ad-unit', 'subject', 'unknown',
];

const PLATFORM_LOGIN_URLS: Record<GamePlatformId, string> = {
  wechat: 'https://mp.weixin.qq.com/',
  alipay: 'https://open.alipay.com/',
  steam: 'https://partner.steamgames.com/',
};

function now(): number {
  return Date.now();
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

const SENSITIVE_KEY_RE = /secret|password|passwd|token|cookie|private.?key|client.?secret|access.?key/i;

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return undefined;
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return typeof value === 'string' ? value.slice(0, 2000) : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitizeValue(item, depth + 1)).filter((item) => item !== undefined);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 100)) {
      if (SENSITIVE_KEY_RE.test(key)) continue;
      const safe = sanitizeValue(item, depth + 1);
      if (safe !== undefined) out[key.slice(0, 100)] = safe;
    }
    return out;
  }
  return undefined;
}

function sanitizeMetadata(value: unknown): Record<string, unknown> {
  const safe = sanitizeValue(value);
  const json = JSON.stringify(safe && typeof safe === 'object' && !Array.isArray(safe) ? safe : {});
  if (json.length > 20_000) {
    throw new GameStoreError('INVALID_INPUT', '平台连接元数据超过 20KB 上限');
  }
  return JSON.parse(json) as Record<string, unknown>;
}

function sanitizeSecret(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-zA-Z0-9_.:-]{1,80}$/.test(key)) continue;
    if (typeof item === 'string') {
      if (item.trim()) out[key] = item.slice(0, 20_000);
    } else if (typeof item === 'number' || typeof item === 'boolean') {
      out[key] = item;
    }
  }
  return Object.keys(out).length ? out : null;
}

interface ConnectionRow {
  id: string;
  user_id: string;
  platform: string;
  account_label: string;
  external_account_id: string | null;
  status: string;
  auth_mode: string;
  secret_enc: string | null;
  metadata_json: string;
  last_verified_at: number | null;
  created_at: number;
  updated_at: number;
}

interface ResourceRow {
  id: string;
  connection_id: string;
  platform: string;
  resource_type: string;
  external_id: string;
  name: string;
  status: string;
  metadata_json: string;
  discovered_at: number;
}

function rowToResource(row: ResourceRow): GamePlatformResource {
  return {
    id: row.id,
    connectionId: row.connection_id,
    platform: row.platform as GamePlatformId,
    type: RESOURCE_TYPES.includes(row.resource_type as GamePlatformResourceType)
      ? row.resource_type as GamePlatformResourceType
      : 'unknown',
    externalId: row.external_id,
    name: row.name,
    status: row.status,
    metadata: parseJsonObject(row.metadata_json),
    discoveredAt: Number(row.discovered_at || 0),
  };
}

function resourcesOfConnection(connectionId: string): GamePlatformResource[] {
  const rows = db.prepare(
    'SELECT * FROM platform_resource_cache WHERE connection_id = ? ORDER BY resource_type, name',
  ).all(connectionId) as unknown as ResourceRow[];
  return rows.map(rowToResource);
}

function rowToConnection(row: ConnectionRow, includeResources = true): GamePlatformConnection {
  const metadata = parseJsonObject(row.metadata_json);
  if (!metadata.loginUrl && isGamePlatformId(row.platform)) metadata.loginUrl = PLATFORM_LOGIN_URLS[row.platform];
  return {
    id: row.id,
    platform: row.platform as GamePlatformId,
    accountLabel: row.account_label,
    ...(row.external_account_id ? { externalAccountId: row.external_account_id } : {}),
    status: CONNECTION_STATUSES.includes(row.status as GamePlatformConnectionStatus)
      ? row.status as GamePlatformConnectionStatus
      : 'error',
    authMode: AUTH_MODES.includes(row.auth_mode as GamePlatformAuthMode)
      ? row.auth_mode as GamePlatformAuthMode
      : 'browser-session',
    hasSecret: !!row.secret_enc,
    metadata,
    ...(row.last_verified_at ? { lastVerifiedAt: Number(row.last_verified_at) } : {}),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    resources: includeResources ? resourcesOfConnection(row.id) : [],
  };
}

function requireConnection(connectionId: string, userId?: string): ConnectionRow {
  const row = (userId
    ? db.prepare('SELECT * FROM platform_connection WHERE id = ? AND user_id = ?').get(connectionId, userId)
    : db.prepare('SELECT * FROM platform_connection WHERE id = ?').get(connectionId)) as ConnectionRow | undefined;
  if (!row) throw new GameStoreError('NOT_FOUND', `平台连接不存在：${connectionId}`);
  return row;
}

export function listGamePlatformConnections(userId = 'guest'): GamePlatformConnection[] {
  const rows = db.prepare(
    'SELECT * FROM platform_connection WHERE user_id = ? ORDER BY updated_at DESC',
  ).all(userId) as unknown as ConnectionRow[];
  return rows.map((row) => rowToConnection(row));
}

export function getGamePlatformConnection(userId: string, connectionId: string): GamePlatformConnection {
  return rowToConnection(requireConnection(connectionId, userId));
}

export interface ConnectPlatformInput {
  userId?: string;
  connectionId?: string;
  platform: GamePlatformId;
  accountLabel?: string;
  externalAccountId?: string;
  authMode?: GamePlatformAuthMode;
  status?: GamePlatformConnectionStatus;
  secret?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

/**
 * 新建/更新平台连接。secret 只以 AES-GCM 密文落库，任何返回结构都只暴露 hasSecret。
 * authMode=browser-session 默认是 pending-login，待官方工具/浏览器确认后由同步结果升级为 connected。
 */
export function connectGamePlatform(input: ConnectPlatformInput): GamePlatformConnection {
  if (!isGamePlatformId(input.platform)) {
    throw new GameStoreError('INVALID_INPUT', `不支持的平台：${String(input.platform)}`);
  }
  const userId = String(input.userId || 'guest');
  const authMode = input.authMode && AUTH_MODES.includes(input.authMode) ? input.authMode : 'browser-session';
  const status = input.status && CONNECTION_STATUSES.includes(input.status)
    ? input.status
    : (authMode === 'browser-session' ? 'pending-login' : 'connected');
  const secret = sanitizeSecret(input.secret);
  const timestamp = now();

  if (input.connectionId) {
    const existing = requireConnection(input.connectionId, userId);
    if (existing.platform !== input.platform) {
      throw new GameStoreError('INVALID_INPUT', '连接平台与已有记录不一致');
    }
    const metadata = sanitizeMetadata({
      loginUrl: PLATFORM_LOGIN_URLS[input.platform],
      ...parseJsonObject(existing.metadata_json),
      ...(input.metadata || {}),
    });
    db.prepare(
      `UPDATE platform_connection
       SET account_label = ?, external_account_id = ?, status = ?, auth_mode = ?,
           secret_enc = ?, metadata_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(
      String(input.accountLabel || existing.account_label || PLATFORM_LABELS[input.platform]).slice(0, 160),
      input.externalAccountId === undefined ? existing.external_account_id : String(input.externalAccountId || '').slice(0, 200) || null,
      status,
      authMode,
      secret ? encrypt(JSON.stringify(secret)) : existing.secret_enc,
      JSON.stringify(metadata),
      timestamp,
      existing.id,
      userId,
    );
    return rowToConnection(requireConnection(existing.id, userId));
  }

  const metadata = sanitizeMetadata({
    loginUrl: PLATFORM_LOGIN_URLS[input.platform],
    ...(input.metadata || {}),
  });
  const id = `gpc_${randomUUID().replace(/-/g, '')}`;
  db.prepare(
    `INSERT INTO platform_connection
      (id, user_id, platform, account_label, external_account_id, status, auth_mode, secret_enc, metadata_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    input.platform,
    String(input.accountLabel || PLATFORM_LABELS[input.platform]).slice(0, 160),
    input.externalAccountId ? String(input.externalAccountId).slice(0, 200) : null,
    status,
    authMode,
    secret ? encrypt(JSON.stringify(secret)) : null,
    JSON.stringify(metadata),
    timestamp,
    timestamp,
  );
  return rowToConnection(requireConnection(id, userId));
}

export function disconnectGamePlatform(userId: string, connectionId: string): boolean {
  const existing = requireConnection(connectionId, userId);
  db.transaction(() => {
    db.prepare('DELETE FROM platform_resource_cache WHERE connection_id = ?').run(existing.id);
    db.prepare(
      `UPDATE platform_connection
       SET status = 'disconnected', secret_enc = NULL, last_verified_at = NULL, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(now(), existing.id, userId);
  })();
  return true;
}

export function deleteGamePlatformConnection(userId: string, connectionId: string): boolean {
  requireConnection(connectionId, userId);
  const info = db.prepare('DELETE FROM platform_connection WHERE id = ? AND user_id = ?').run(connectionId, userId);
  return Number((info as { changes?: number }).changes || 0) > 0;
}

/** 仅内部凭据消费者使用；路由不得直接返回。 */
export function getGamePlatformSecret(userId: string, connectionId: string): Record<string, unknown> | null {
  const row = requireConnection(connectionId, userId);
  if (!row.secret_enc) return null;
  try {
    return parseJsonObject(decrypt(row.secret_enc));
  } catch {
    return null;
  }
}

export interface PlatformResourceInput {
  type: GamePlatformResourceType | string;
  externalId: string;
  name?: string;
  status?: string;
  metadata?: Record<string, unknown>;
}

export function replaceGamePlatformResources(
  userId: string,
  connectionId: string,
  inputResources: PlatformResourceInput[],
  opts: { verified?: boolean } = {},
): GamePlatformConnection {
  const connection = requireConnection(connectionId, userId);
  if (!Array.isArray(inputResources)) throw new GameStoreError('INVALID_INPUT', 'resources 必须是数组');
  const normalized: Array<Required<Pick<PlatformResourceInput, 'type' | 'externalId'>> & PlatformResourceInput> = [];
  const seen = new Set<string>();
  for (const raw of inputResources.slice(0, 1000)) {
    const externalId = String(raw?.externalId || '').trim().slice(0, 240);
    if (!externalId) continue;
    const type = RESOURCE_TYPES.includes(raw.type as GamePlatformResourceType)
      ? String(raw.type)
      : 'unknown';
    const key = `${type}:${externalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({
      type,
      externalId,
      name: String(raw.name || externalId).trim().slice(0, 240),
      status: String(raw.status || '').trim().slice(0, 120),
      metadata: sanitizeMetadata(raw.metadata || {}),
    });
  }
  const timestamp = now();
  db.transaction(() => {
    db.prepare('DELETE FROM platform_resource_cache WHERE connection_id = ?').run(connection.id);
    const insert = db.prepare(
      `INSERT INTO platform_resource_cache
        (id, connection_id, user_id, platform, resource_type, external_id, name, status, metadata_json, discovered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const resource of normalized) {
      insert.run(
        `gpr_${randomUUID().replace(/-/g, '')}`,
        connection.id,
        userId,
        connection.platform,
        resource.type,
        resource.externalId,
        resource.name || resource.externalId,
        resource.status || '',
        JSON.stringify(resource.metadata || {}),
        timestamp,
      );
    }
    db.prepare(
      `UPDATE platform_connection
       SET status = ?, last_verified_at = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(
      opts.verified === false ? 'needs-verification' : 'connected',
      opts.verified === false ? null : timestamp,
      timestamp,
      connection.id,
      userId,
    );
  })();
  return rowToConnection(requireConnection(connection.id, userId));
}

function resourcesForTarget(userId: string, platform: GamePlatformId): GamePlatformResource[] {
  const rows = db.prepare(
    `SELECT r.* FROM platform_resource_cache r
     JOIN platform_connection c ON c.id = r.connection_id
     WHERE c.user_id = ? AND c.platform = ? AND c.status = 'connected'
     ORDER BY r.discovered_at DESC`,
  ).all(userId, platform) as unknown as ResourceRow[];
  return rows.map(rowToResource);
}

function uniqueById(resources: GamePlatformResource[]): GamePlatformResource[] {
  return [...new Map(resources.map((item) => [`${item.type}:${item.externalId}`, item])).values()];
}

function compactTitle(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s\-_·:：()（）【】[\]「」]/g, '')
    .replace(/(remix|demo|prototype|模板|副本|游戏|小游戏|模式)+$/g, '');
}

/**
 * 多候选中只在“作品标题与资源名唯一强匹配”时自动选择，避免瞎猜；
 * 命中多个同分项或没有明显匹配时返回 null，保持原有候选清单流程。
 */
function guessResourceByTitle(projectTitle: string, items: GamePlatformResource[]): GamePlatformResource | null {
  const desired = compactTitle(projectTitle);
  if (desired.length < 2) return null;
  const scored = items
    .map((item) => {
      const name = compactTitle(item.name);
      if (name.length < 2) return { item, score: 0 };
      if (name === desired) return { item, score: 100 };
      const shorter = Math.min(name.length, desired.length);
      if (shorter >= 2 && (name.includes(desired) || desired.includes(name))) {
        return { item, score: 40 + shorter };
      }
      return { item, score: 0 };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  if (scored.length > 1 && scored[0].score === scored[1].score) return null;
  return scored[0].item;
}

export function autoConfigureGameTargetFromConnections(
  projectId: string,
  targetId: GameTargetId,
  userId = 'guest',
): { targets: ReturnType<typeof listGameProjectTargets>; matchedResources: GamePlatformResource[] } {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  const platform: GamePlatformId | null = targetId === 'wechat-minigame'
    ? 'wechat'
    : targetId === 'alipay-minigame'
      ? 'alipay'
      : targetId.startsWith('steam-')
        ? 'steam'
        : null;
  if (!platform) {
    throw new GameStoreError('INVALID_INPUT', `${targetId} 不需要平台账号资源`);
  }
  const resources = resourcesForTarget(userId, platform);
  if (!resources.length) {
    throw new GameStoreError(
      'PREREQ_MISSING',
      `未找到已同步的 ${PLATFORM_LABELS[platform]} 资源。请先完成账号登录并同步资源，或在平台后台创建后再同步。`,
    );
  }
  const current = project.targets.find((target) => target.id === targetId);
  const profile: Record<string, unknown> = {};
  let matched: GamePlatformResource[] = [];

  if (platform === 'wechat' || platform === 'alipay') {
    const minigames = uniqueById(resources.filter((item) => item.type === 'minigame' && item.externalId));
    if (!minigames.length) {
      throw new GameStoreError('PREREQ_MISSING', `账号下没有发现${PLATFORM_LABELS[platform]}应用，请先在平台后台创建`);
    }
    let selected = current?.profile.appId
      ? minigames.find((item) => item.externalId === current.profile.appId)
      : undefined;
    if (!selected && minigames.length === 1) selected = minigames[0];
    if (!selected && minigames.length > 1) selected = guessResourceByTitle(project.title, minigames) || undefined;
    if (!selected) {
      throw new GameStoreError('RESOURCE_AMBIGUOUS', `账号下有 ${minigames.length} 个${PLATFORM_LABELS[platform]}应用，请选择要发布的应用`, {
        details: { candidates: minigames.map((item) => ({ externalId: item.externalId, name: item.name })) },
      });
    }
    matched.push(selected);
    profile.appId = selected.externalId;
    const adUnits = uniqueById(resources.filter((item) => item.type === 'ad-unit' && item.externalId));
    if (adUnits.length) {
      const placements: GameAdPlacement[] = adUnits.slice(0, 20).map((item) => {
        const rawKind = String(item.metadata.kind || item.name || '').toLowerCase();
        const kind: GameAdPlacement['kind'] = /interstitial|插屏/.test(rawKind)
          ? 'interstitial'
          : /banner|横幅/.test(rawKind)
            ? 'banner'
            : 'rewarded';
        return { kind, adUnitId: item.externalId, enabled: true };
      });
      profile.adPlacements = placements;
      matched.push(...adUnits.slice(0, 20));
    }
  } else {
    const apps = uniqueById(resources.filter((item) => item.type === 'app' && item.externalId));
    const depots = uniqueById(resources.filter((item) => item.type === 'depot' && item.externalId));
    if (!apps.length) {
      throw new GameStoreError('PREREQ_MISSING', 'Steamworks 账号下没有发现可管理的 AppID');
    }
    let app = current?.profile.steamAppId
      ? apps.find((item) => item.externalId === current.profile.steamAppId)
      : undefined;
    if (!app && apps.length === 1) app = apps[0];
    if (!app && apps.length > 1) app = guessResourceByTitle(project.title, apps) || undefined;
    if (!app) {
      throw new GameStoreError('RESOURCE_AMBIGUOUS', `发现 ${apps.length} 个 Steam App，请选择要发布的 AppID`, {
        details: { candidates: apps.map((item) => ({ externalId: item.externalId, name: item.name })) },
      });
    }
    const relatedDepots = depots.filter((item) => !item.metadata.appId || String(item.metadata.appId) === app!.externalId);
    let depot = current?.profile.steamDepotId
      ? relatedDepots.find((item) => item.externalId === current.profile.steamDepotId)
      : undefined;
    if (!depot && relatedDepots.length === 1) depot = relatedDepots[0];
    if (!depot) {
      throw new GameStoreError('RESOURCE_AMBIGUOUS', `Steam App ${app.externalId} 需要选择 DepotID`, {
        details: { candidates: relatedDepots.map((item) => ({ externalId: item.externalId, name: item.name })) },
      });
    }
    matched.push(app, depot);
    profile.steamAppId = app.externalId;
    profile.steamDepotId = depot.externalId;
    profile.steamBranch = current?.profile.steamBranch || 'qa';
  }

  const targets = patchGameProjectTarget(projectId, targetId, { status: 'configured', profile });
  return { targets, matchedResources: matched };
}

export { PLATFORM_LABELS, GAME_PLATFORM_IDS };
