import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import {
  getWorkspaceContext,
  type WorkspaceContext,
} from './enterprise-workspace.js';

export type MarketItemType = 'agent' | 'skill' | 'tool';
export type MarketChannelScope = 'official' | 'workspace';

export const OFFICIAL_CHANNEL_IDS: Record<MarketItemType, string> = {
  agent: 'official-agents',
  skill: 'official-skills',
  tool: 'official-tools',
};

const HIDE_KEY_PREFIX = 'marketplace_hub_hidden:';

interface ChannelRow {
  id: string;
  workspace_id: string | null;
  scope: MarketChannelScope;
  kind: MarketItemType;
  name: string;
  description: string;
  enabled: number;
  created_by: string | null;
  created_at: number;
  updated_at: number;
}

interface ListingRow {
  id: string;
  channel_id: string;
  item_type: MarketItemType;
  item_id: string;
  owner_user_id: string;
  workspace_id: string | null;
  name: string;
  description: string;
  snapshot_json: string;
  version_no: number;
  published: number;
  installs: number;
  created_at: number;
  updated_at: number;
}

interface HiddenState {
  channels: string[];
  listings: string[];
}

let schemaReady = false;

function parseHidden(raw: unknown): HiddenState {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return {
      channels: Array.isArray(value?.channels) ? value.channels.filter((x: unknown) => typeof x === 'string') : [],
      listings: Array.isArray(value?.listings) ? value.listings.filter((x: unknown) => typeof x === 'string') : [],
    };
  } catch {
    return { channels: [], listings: [] };
  }
}

export function getMarketplaceHiddenState(userId: string): HiddenState {
  const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(HIDE_KEY_PREFIX + userId) as
    { value?: string } | undefined;
  return parseHidden(row?.value);
}

function saveMarketplaceHiddenState(userId: string, state: HiddenState): void {
  const normalized = {
    channels: [...new Set(state.channels)].sort(),
    listings: [...new Set(state.listings)].sort(),
  };
  db.prepare(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(HIDE_KEY_PREFIX + userId, JSON.stringify(normalized), Date.now());
}

function itemTable(type: MarketItemType): string {
  if (type === 'agent') return 'agent';
  if (type === 'skill') return 'skill';
  return 'custom_tool';
}

function itemRow(type: MarketItemType, itemId: string): any | undefined {
  return db.prepare(`SELECT * FROM ${itemTable(type)} WHERE id = ?`).get(itemId) as any;
}

function snapshotOf(type: MarketItemType, row: any): Record<string, unknown> {
  const copy = { ...row };
  delete copy.user_id;
  delete copy.is_public;
  delete copy.installs;
  delete copy.hidden;
  delete copy.shared;
  delete copy.canManage;
  if (type === 'tool') delete copy.is_builtin;
  return copy;
}

function nameOf(type: MarketItemType, row: any): string {
  return String(row?.name || `${type}-${row?.id || ''}`);
}

function descriptionOf(type: MarketItemType, row: any): string {
  if (type === 'agent' && row?.description) return String(row.description);
  return String(row?.description || '');
}

function insertVersion(listing: ListingRow, versionNo: number, snapshotJson: string, createdBy: string, note = ''): void {
  db.prepare(
    `INSERT OR REPLACE INTO marketplace_listing_version
      (id, listing_id, version_no, snapshot_json, change_note, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(uuid(), listing.id, versionNo, snapshotJson, note, createdBy, Date.now());
}

function upsertListing(input: {
  channel: ChannelRow;
  itemType: MarketItemType;
  item: any;
  actorUserId: string;
  note?: string;
}): ListingRow {
  const { channel, itemType, item, actorUserId } = input;
  const snapshot = snapshotOf(itemType, item);
  const snapshotJson = JSON.stringify(snapshot);
  const now = Date.now();
  const existing = db.prepare(
    `SELECT * FROM marketplace_listing
     WHERE channel_id = ? AND item_type = ? AND item_id = ?`,
  ).get(channel.id, itemType, String(item.id)) as ListingRow | undefined;

  if (!existing) {
    const id = uuid();
    db.prepare(
      `INSERT INTO marketplace_listing
        (id, channel_id, item_type, item_id, owner_user_id, workspace_id, name, description,
         snapshot_json, version_no, published, installs, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 0, ?, ?)`,
    ).run(
      id, channel.id, itemType, String(item.id), String(item.user_id || actorUserId),
      channel.workspace_id, nameOf(itemType, item), descriptionOf(itemType, item),
      snapshotJson, now, now,
    );
    const created = db.prepare('SELECT * FROM marketplace_listing WHERE id = ?').get(id) as ListingRow;
    insertVersion(created, 1, snapshotJson, actorUserId, input.note || '首次上架');
    return created;
  }

  const changed = existing.snapshot_json !== snapshotJson;
  const nextVersion = changed ? existing.version_no + 1 : existing.version_no;
  db.prepare(
    `UPDATE marketplace_listing
     SET owner_user_id = ?, workspace_id = ?, name = ?, description = ?, snapshot_json = ?,
         version_no = ?, published = 1, updated_at = ?
     WHERE id = ?`,
  ).run(
    String(item.user_id || actorUserId), channel.workspace_id, nameOf(itemType, item),
    descriptionOf(itemType, item), snapshotJson, nextVersion, now, existing.id,
  );
  if (changed) insertVersion({ ...existing, version_no: nextVersion }, nextVersion, snapshotJson, actorUserId, input.note || '内容更新');
  return db.prepare('SELECT * FROM marketplace_listing WHERE id = ?').get(existing.id) as ListingRow;
}

function ensureOfficialChannel(kind: MarketItemType, name: string, description: string, now: number): void {
  db.prepare(
    `INSERT OR IGNORE INTO marketplace_channel
      (id, workspace_id, scope, kind, name, description, enabled, created_by, created_at, updated_at)
     VALUES (?, NULL, 'official', ?, ?, ?, 1, 'system', ?, ?)`,
  ).run(OFFICIAL_CHANNEL_IDS[kind], kind, name, description, now, now);
}

function syncOfficialBuiltinListings(): void {
  const channels = Object.fromEntries(
    (db.prepare("SELECT * FROM marketplace_channel WHERE scope = 'official'").all() as ChannelRow[])
      .map((channel) => [channel.kind, channel]),
  ) as Record<MarketItemType, ChannelRow>;

  const agents = db.prepare(
    'SELECT * FROM agent WHERE COALESCE(is_builtin, 0) = 1 OR COALESCE(is_default, 0) = 1',
  ).all() as any[];
  for (const item of agents) {
    upsertListing({
      channel: channels.agent,
      itemType: 'agent',
      item: { ...item, user_id: item.user_id || 'guest' },
      actorUserId: 'system',
      note: '官方内置版本',
    });
  }

  const skills = db.prepare("SELECT * FROM skill WHERE COALESCE(source, '') = 'builtin'").all() as any[];
  for (const item of skills) {
    upsertListing({
      channel: channels.skill,
      itemType: 'skill',
      item,
      actorUserId: 'system',
      note: '官方内置版本',
    });
  }
}

export function ensureMarketplaceHubSchema(): void {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS marketplace_channel (
      id TEXT PRIMARY KEY,
      workspace_id TEXT,
      scope TEXT NOT NULL DEFAULT 'workspace',
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_marketplace_channel_workspace
      ON marketplace_channel(workspace_id, scope, kind, enabled);
    CREATE TABLE IF NOT EXISTS marketplace_listing (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL REFERENCES marketplace_channel(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL,
      item_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      workspace_id TEXT,
      name TEXT NOT NULL,
      description TEXT,
      snapshot_json TEXT NOT NULL,
      version_no INTEGER NOT NULL DEFAULT 1,
      published INTEGER NOT NULL DEFAULT 1,
      installs INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(channel_id, item_type, item_id)
    );
    CREATE INDEX IF NOT EXISTS idx_marketplace_listing_channel
      ON marketplace_listing(channel_id, published, updated_at);
    CREATE TABLE IF NOT EXISTS marketplace_listing_version (
      id TEXT PRIMARY KEY,
      listing_id TEXT NOT NULL REFERENCES marketplace_listing(id) ON DELETE CASCADE,
      version_no INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      change_note TEXT,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE(listing_id, version_no)
    );
  `);
  const now = Date.now();
  ensureOfficialChannel('agent', '默认智能体商城', '官方默认智能体，仅超级管理员维护', now);
  ensureOfficialChannel('skill', '默认技能商城', '官方默认技能，仅超级管理员维护', now);
  ensureOfficialChannel('tool', '默认工具商城', '官方默认工具，仅超级管理员维护', now);
  syncOfficialBuiltinListings();
  schemaReady = true;
}

export function officialMarketplaceEnabled(ctx: WorkspaceContext): boolean {
  return ctx.workspace.settings?.officialMarketplaceEnabled !== false;
}

export function marketContext(userId: string, requestedTenantId = ''): WorkspaceContext | null {
  ensureMarketplaceHubSchema();
  return getWorkspaceContext(userId, requestedTenantId);
}

function channelAccessible(ctx: WorkspaceContext, channel: ChannelRow, allowDisabled = false): boolean {
  if (!allowDisabled && !channel.enabled) return false;
  if (channel.scope === 'official') return ctx.isSuperAdmin || officialMarketplaceEnabled(ctx);
  return channel.workspace_id === ctx.workspace.id;
}

export function canManageChannel(ctx: WorkspaceContext, channel: ChannelRow): boolean {
  if (channel.scope === 'official') return ctx.isSuperAdmin;
  return ctx.isTenantAdmin && channel.workspace_id === ctx.workspace.id;
}

function channelById(channelId: string): ChannelRow | undefined {
  return db.prepare('SELECT * FROM marketplace_channel WHERE id = ?').get(channelId) as ChannelRow | undefined;
}

function listingById(listingId: string): ListingRow | undefined {
  return db.prepare('SELECT * FROM marketplace_listing WHERE id = ?').get(listingId) as ListingRow | undefined;
}

function channelDto(ctx: WorkspaceContext, channel: ChannelRow, hidden: HiddenState) {
  const listingCount = (db.prepare(
    `SELECT COUNT(*) AS n FROM marketplace_listing
     WHERE channel_id = ? AND published = 1`,
  ).get(channel.id) as { n: number }).n;
  const canManage = canManageChannel(ctx, channel);
  return {
    id: channel.id,
    workspaceId: channel.workspace_id,
    scope: channel.scope,
    kind: channel.kind,
    name: channel.name,
    description: channel.description || '',
    enabled: !!channel.enabled,
    listingCount,
    hidden: hidden.channels.includes(channel.id),
    canManage,
    canSubmit: channel.scope === 'official'
      ? ctx.isSuperAdmin
      : channel.workspace_id === ctx.workspace.id && !!channel.enabled,
  };
}

export function listChannels(
  ctx: WorkspaceContext,
  kind: MarketItemType | '',
  userId: string,
): { officialMarketplaceEnabled: boolean; items: ReturnType<typeof channelDto>[] } {
  const hidden = getMarketplaceHiddenState(userId);
  const officialEnabled = officialMarketplaceEnabled(ctx);
  const rows: ChannelRow[] = [];
  if (!kind || kind === 'agent' || kind === 'skill' || kind === 'tool') {
    const sqlKind = kind ? ' AND kind = ?' : '';
    const params = kind ? [kind] : [];
    if (ctx.isSuperAdmin || officialEnabled) {
      rows.push(...(db.prepare(
        `SELECT * FROM marketplace_channel WHERE scope = 'official'${sqlKind}
         ORDER BY CASE kind WHEN 'agent' THEN 1 WHEN 'skill' THEN 2 ELSE 3 END`,
      ).all(...params) as ChannelRow[]));
    }
    rows.push(...(db.prepare(
      `SELECT * FROM marketplace_channel
       WHERE scope = 'workspace' AND workspace_id = ?${sqlKind}
       ORDER BY created_at ASC`,
    ).all(ctx.workspace.id, ...params) as ChannelRow[]));
  }
  return {
    officialMarketplaceEnabled: officialEnabled,
    items: rows
      .filter((channel) => channel.enabled || canManageChannel(ctx, channel))
      .map((channel) => channelDto(ctx, channel, hidden)),
  };
}

export function createChannel(
  ctx: WorkspaceContext,
  userId: string,
  input: { kind?: string; name?: string; description?: string },
): any {
  if (!ctx.isTenantAdmin) throw new Error('只有企业管理员可以创建企业商城');
  const kind = String(input.kind || '') as MarketItemType;
  if (!['agent', 'skill', 'tool'].includes(kind)) throw new Error('商城类型必须为 agent、skill 或 tool');
  const name = String(input.name || '').trim();
  if (!name || name.length > 60) throw new Error('商城名称需为 1-60 个字符');
  const now = Date.now();
  const id = `mkt_${uuid().replace(/-/g, '').slice(0, 16)}`;
  db.prepare(
    `INSERT INTO marketplace_channel
      (id, workspace_id, scope, kind, name, description, enabled, created_by, created_at, updated_at)
     VALUES (?, ?, 'workspace', ?, ?, ?, 1, ?, ?, ?)`,
  ).run(id, ctx.workspace.id, kind, name, String(input.description || '').slice(0, 500), ctx.workspace.id, now, now);
  const channel = channelById(id)!;
  return channelDto(ctx, channel, getMarketplaceHiddenState(userId));
}

export function updateChannel(
  ctx: WorkspaceContext,
  channelId: string,
  patch: { name?: string; description?: string; enabled?: boolean },
): any {
  const channel = channelById(channelId);
  if (!channel || !channelAccessible(ctx, channel, true) || !canManageChannel(ctx, channel)) {
    throw new Error('商城不存在或无权管理');
  }
  const sets: string[] = [];
  const vals: any[] = [];
  if (patch.name !== undefined) {
    const name = String(patch.name || '').trim();
    if (!name || name.length > 60) throw new Error('商城名称需为 1-60 个字符');
    sets.push('name = ?'); vals.push(name);
  }
  if (patch.description !== undefined) { sets.push('description = ?'); vals.push(String(patch.description || '').slice(0, 500)); }
  if (patch.enabled !== undefined) { sets.push('enabled = ?'); vals.push(patch.enabled ? 1 : 0); }
  if (!sets.length) return channelDto(ctx, channel, getMarketplaceHiddenState(ctx.workspace.id));
  sets.push('updated_at = ?'); vals.push(Date.now(), channelId);
  db.prepare(`UPDATE marketplace_channel SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  return channelDto(ctx, channelById(channelId)!, getMarketplaceHiddenState(ctx.workspace.id));
}

export function deleteChannel(ctx: WorkspaceContext, channelId: string): void {
  const channel = channelById(channelId);
  if (!channel || !channelAccessible(ctx, channel, true) || !canManageChannel(ctx, channel)) {
    throw new Error('商城不存在或无权管理');
  }
  if (channel.scope === 'official') throw new Error('官方默认商城不可删除，可停用');
  const listings = db.prepare('SELECT id FROM marketplace_listing WHERE channel_id = ?').all(channelId) as Array<{ id: string }>;
  for (const listing of listings) {
    db.prepare('DELETE FROM marketplace_listing_version WHERE listing_id = ?').run(listing.id);
  }
  db.prepare('DELETE FROM marketplace_listing WHERE channel_id = ?').run(channelId);
  db.prepare('DELETE FROM marketplace_channel WHERE id = ?').run(channelId);
}

export function setChannelHidden(ctx: WorkspaceContext, channelId: string, userId: string, hidden: boolean): any {
  const channel = channelById(channelId);
  if (!channel || !channelAccessible(ctx, channel, true)) throw new Error('商城不存在或无权设置');
  const state = getMarketplaceHiddenState(userId);
  state.channels = state.channels.filter((id) => id !== channelId);
  if (hidden) state.channels.push(channelId);
  saveMarketplaceHiddenState(userId, state);
  return channelDto(ctx, channel, state);
}

function channelAndListingForRead(ctx: WorkspaceContext, listingId: string) {
  const listing = listingById(listingId);
  if (!listing) throw new Error('商城条目不存在');
  const channel = channelById(listing.channel_id);
  if (!channel || !channelAccessible(ctx, channel)) throw new Error('商城条目不存在或无权访问');
  return { listing, channel };
}

export function listChannelItems(ctx: WorkspaceContext, channelId: string, userId: string): any[] {
  const channel = channelById(channelId);
  if (!channel || !channelAccessible(ctx, channel)) throw new Error('商城不存在或无权访问');
  const hidden = getMarketplaceHiddenState(userId);
  const rows = db.prepare(
    `SELECT * FROM marketplace_listing
     WHERE channel_id = ? AND published = 1
     ORDER BY updated_at DESC`,
  ).all(channelId) as ListingRow[];
  return rows.map((row) => {
    let snapshot: any = {};
    try { snapshot = JSON.parse(row.snapshot_json); } catch { /* 保留基本信息 */ }
    return {
      id: row.id,
      listingId: row.id,
      channelId: row.channel_id,
      itemType: row.item_type,
      itemId: row.item_id,
      ownerUserId: row.owner_user_id,
      name: row.name,
      description: row.description || '',
      version: row.version_no,
      installs: row.installs,
      hidden: hidden.listings.includes(row.id),
      mine: row.owner_user_id === userId,
      canManage: canManageChannel(ctx, channel) || row.owner_user_id === userId,
      avatar: snapshot.avatar || null,
      category: snapshot.category || '',
      type: snapshot.type || snapshot.runtime || 'harness',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export function submitListing(
  ctx: WorkspaceContext,
  userId: string,
  channelId: string,
  itemType: MarketItemType,
  itemId: string,
): any {
  const channel = channelById(channelId);
  if (!channel || !channelAccessible(ctx, channel, true)) throw new Error('商城不存在或无权推送');
  if (channel.kind !== itemType) throw new Error('条目类型与商城类型不一致');
  const item = itemRow(itemType, itemId);
  if (!item) throw new Error('要推送的条目不存在');
  if (channel.scope === 'official') {
    if (!ctx.isSuperAdmin) throw new Error('官方默认商城只有超级管理员可以新增或更新');
  } else {
    if (channel.workspace_id !== ctx.workspace.id) throw new Error('只能推送到当前企业的商城');
    if (String(item.user_id || '') !== userId) throw new Error('只能推送自己创建的条目到企业商城');
    if (!channel.enabled) throw new Error('商城已停用');
  }
  const listing = upsertListing({ channel, itemType, item, actorUserId: userId });
  return listChannelItems(ctx, channel.id, userId).find((item) => item.id === listing.id) || {
    id: listing.id,
    listingId: listing.id,
    channelId: channel.id,
    itemType,
    itemId,
    name: listing.name,
    version: listing.version_no,
  };
}

export function setListingPublished(
  ctx: WorkspaceContext,
  userId: string,
  listingId: string,
  published: boolean,
): any {
  const { listing, channel } = channelAndListingForRead(ctx, listingId);
  if (!canManageChannel(ctx, channel) && listing.owner_user_id !== userId) throw new Error('无权管理该商城条目');
  db.prepare('UPDATE marketplace_listing SET published = ?, updated_at = ? WHERE id = ?')
    .run(published ? 1 : 0, Date.now(), listingId);
  return listChannelItems(ctx, channel.id, userId).find((item) => item.id === listingId)
    || { id: listingId, published };
}

export function setListingHidden(
  ctx: WorkspaceContext,
  userId: string,
  listingId: string,
  hidden: boolean,
): any {
  const { listing, channel } = channelAndListingForRead(ctx, listingId);
  const state = getMarketplaceHiddenState(userId);
  state.listings = state.listings.filter((id) => id !== listingId);
  if (hidden) state.listings.push(listingId);
  saveMarketplaceHiddenState(userId, state);
  const list = listChannelItems(ctx, channel.id, userId).find((item) => item.id === listingId);
  return { ...(list || { id: listingId, channelId: listing.channel_id }), hidden };
}

export function listListingVersions(ctx: WorkspaceContext, listingId: string): any[] {
  const { channel } = channelAndListingForRead(ctx, listingId);
  if (!canManageChannel(ctx, channel)) throw new Error('只有商城管理员可以查看版本记录');
  const rows = db.prepare(
    `SELECT version_no, change_note, created_by, created_at
     FROM marketplace_listing_version WHERE listing_id = ? ORDER BY version_no DESC`,
  ).all(listingId) as any[];
  return rows.map((row) => ({
    version: row.version_no,
    note: row.change_note || '',
    createdBy: row.created_by || '',
    createdAt: row.created_at,
  }));
}

export function restoreListingVersion(
  ctx: WorkspaceContext,
  userId: string,
  listingId: string,
  versionNo: number,
): any {
  const listing = listingById(listingId);
  if (!listing) throw new Error('商城条目不存在');
  const channel = channelById(listing.channel_id);
  if (!channel || !canManageChannel(ctx, channel)) throw new Error('无权恢复该商城条目');
  const target = db.prepare(
    'SELECT snapshot_json FROM marketplace_listing_version WHERE listing_id = ? AND version_no = ?',
  ).get(listingId, versionNo) as { snapshot_json?: string } | undefined;
  if (!target?.snapshot_json) throw new Error('目标版本不存在');
  const nextVersion = listing.version_no + 1;
  const now = Date.now();
  db.prepare(
    `UPDATE marketplace_listing
     SET snapshot_json = ?, version_no = ?, published = 1, updated_at = ?
     WHERE id = ?`,
  ).run(target.snapshot_json, nextVersion, now, listingId);
  insertVersion({ ...listing, version_no: nextVersion }, nextVersion, target.snapshot_json, userId, `恢复到 v${versionNo}`);
  return listChannelItems(ctx, channel.id, userId).find((item) => item.id === listingId);
}

function uniqueToolName(base: string, userId: string): string {
  const root = String(base || '工具副本').trim() || '工具副本';
  if (!db.prepare('SELECT id FROM custom_tool WHERE name = ?').get(root)) return root;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${root} (${i})`;
    if (!db.prepare('SELECT id FROM custom_tool WHERE name = ?').get(candidate)) return candidate;
  }
  return `${root} (${Date.now()})`;
}

function copySnapshotToLocal(
  type: MarketItemType,
  snapshot: Record<string, any>,
  userId: string,
  channelId: string,
  versionNo: number,
): string {
  const table = itemTable(type);
  const columns = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name));
  const now = Date.now();
  const row: Record<string, any> = { ...snapshot };
  row.id = uuid();
  row.user_id = userId;
  row.is_public = 0;
  if (type === 'agent') {
    row.is_builtin = 0;
    row.is_default = 0;
    row.source = 'marketplace';
    row.remote_source_id = channelId;
    row.version = versionNo;
    row.installs = 0;
    row.created_at = now;
    row.updated_at = now;
  } else if (type === 'skill') {
    row.enabled = 1;
    row.installs = 0;
    row.source = 'local';
    row.created_at = now;
  } else {
    row.name = uniqueToolName(row.name, userId);
    row.enabled = 1;
    row.source = 'remote';
    row.remote_source_id = channelId;
    row.created_at = now;
    row.updated_at = now;
  }
  const keys = Object.keys(row).filter((key) => columns.has(key));
  db.prepare(
    `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
  ).run(...keys.map((key) => row[key]));
  return String(row.id);
}

export function pullListing(ctx: WorkspaceContext, userId: string, listingId: string): any {
  const { listing, channel } = channelAndListingForRead(ctx, listingId);
  if (!listing.published) throw new Error('商城条目已下架');
  let snapshot: Record<string, any>;
  try {
    snapshot = JSON.parse(listing.snapshot_json);
  } catch {
    throw new Error('商城条目快照损坏');
  }
  const localId = copySnapshotToLocal(listing.item_type, snapshot, userId, channel.id, listing.version_no);
  db.prepare('UPDATE marketplace_listing SET installs = COALESCE(installs, 0) + 1 WHERE id = ?').run(listing.id);
  return {
    id: localId,
    sourceListingId: listing.id,
    channelId: channel.id,
    itemType: listing.item_type,
    name: listing.name,
    version: listing.version_no,
  };
}
