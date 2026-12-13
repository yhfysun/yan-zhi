// 手机通知进 AI · 服务层（2026-12-11，P1）。
// ------------------------------------------------------------------
// 场景：Android NotificationListenerService 采集 → 批量上报 → 桌面端经统一设备通道
//       （notif 通道）实时收到 → 验证码自动写剪贴板 / 其余通知可选 AI 摘要进会话。
//
// 设计取舍：
//   1) 默认**白名单**（方案硬要求「默认只同步 IM 与验证码类」）—— 通知正文是隐私面最大的
//      数据，默认必须窄；黑名单 / 全量模式由用户显式切换，设置页可见可改。
//   2) 落库 + 滚动窗口（最近 500 条），与剪贴板同步池同哲学；不设 TTL（用户手动清空）。
//   3) 验证码提取复用 services/verification-codes.ts 的 extractVerificationCode ——
//      短信与通知同口径，不造第二套启发式（两处实现必然漂移，台账教训）。
//   4) 只在命中「验证码上下文关键词」时才提码，避免把订单号 / 金额当成验证码。
//   5) HTTP ingest 负责落库与守门，统一设备通道只负责实时转发 —— 与剪贴板同一分层。
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { extractVerificationCode } from './verification-codes.js';
import { publishToChannel } from './device-channel.js';
import { registerLocalCapability } from './devices.js';

// 能力登记：本节点支持通知镜像（GET /api/devices/hello 的 capabilities 由此推导）
registerLocalCapability('notifications');

/** 同步池保留上限：只留最近 500 条 */
const MAX_KEEP = 500;
/** 单次上报上限（防脚本灌库；正常一次最多几十条） */
const MAX_BATCH = 50;
/** 标题 / 正文各自的长度上限 */
const MAX_TEXT = 4096;

/** 默认白名单：IM 与验证码类（方案口径）。用户可在设置页增删。 */
export const DEFAULT_IM_PACKAGES = [
  'com.tencent.mm', // 微信
  'com.tencent.mobileqq', // QQ
  'com.alibaba.android.rimet', // 钉钉
  'com.ss.android.lark', // 飞书
  'com.eg.android.AlipayGphone', // 支付宝
  'com.google.android.apps.messaging', // Google 信息
  'com.samsung.android.messaging', // 三星信息
  'com.android.mms', // 原生短信
  'com.xiaomi.mms', // 小米短信
  'com.huawei.mms', // 华为信息
  'org.telegram.messenger',
  'com.whatsapp',
  'com.discord',
  'com.slack',
  'com.microsoft.teams',
];

export type FilterMode = 'whitelist' | 'blacklist' | 'all';

export interface NotificationFilter {
  mode: FilterMode;
  packages: string[];
  /** 桌面端是否接收通知镜像（关掉=不展示、不写剪贴板、不进会话） */
  enabled: boolean;
  /** 其余通知是否送 AI 摘要进会话（验证码类始终只写剪贴板，不进会话） */
  aiSummary: boolean;
}

const FILTER_KEY_PREFIX = 'device_notification_filter:';

/** 读取过滤配置；未配置 / 损坏 → 默认白名单（隐私默认窄）。 */
export function getNotificationFilter(userId: string): NotificationFilter {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(FILTER_KEY_PREFIX + userId) as { value?: string } | undefined;
    if (row?.value) {
      const v = JSON.parse(row.value);
      const mode: FilterMode = v?.mode === 'blacklist' || v?.mode === 'all' ? v.mode : 'whitelist';
      const packages = Array.isArray(v?.packages) ? v.packages.map(String).slice(0, 200) : [];
      return {
        mode,
        packages: packages.length ? packages : [...DEFAULT_IM_PACKAGES],
        enabled: v?.enabled !== false,
        aiSummary: !!v?.aiSummary,
      };
    }
  } catch { /* 配置损坏 → 回落默认白名单 */ }
  return { mode: 'whitelist', packages: [...DEFAULT_IM_PACKAGES], enabled: true, aiSummary: false };
}

/** 写入过滤配置（落 app_config，重启不丢）。 */
export function setNotificationFilter(userId: string, next: Partial<NotificationFilter>): NotificationFilter {
  const cur = getNotificationFilter(userId);
  const mode: FilterMode = next.mode === 'blacklist' || next.mode === 'all' || next.mode === 'whitelist' ? next.mode : cur.mode;
  const packages = Array.isArray(next.packages)
    ? next.packages.map((p) => String(p).trim()).filter(Boolean).slice(0, 200)
    : cur.packages;
  const filter: NotificationFilter = {
    mode,
    packages,
    enabled: next.enabled !== undefined ? !!next.enabled : cur.enabled,
    aiSummary: next.aiSummary !== undefined ? !!next.aiSummary : cur.aiSummary,
  };
  try {
    db.prepare('INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES (?, ?, ?)').run(
      FILTER_KEY_PREFIX + userId,
      JSON.stringify(filter),
      Date.now(),
    );
  } catch { /* 写失败时本次调用仍按新过滤生效（内存态），下次读取回落旧值 */ }
  return filter;
}

/** 包名是否放行：白名单命中才收、黑名单命中即拒、all 全收。 */
export function shouldAcceptPackage(filter: NotificationFilter, packageName: string): boolean {
  const pkg = String(packageName || '').trim();
  if (!pkg) return false;
  if (filter.mode === 'all') return true;
  const hit = filter.packages.includes(pkg);
  return filter.mode === 'whitelist' ? hit : !hit;
}

/** 验证码上下文关键词（方案：4–8 位数字 + 上下文关键词） */
const VERIFY_CONTEXT = /(验证码|校验码|动态码|验证口令|短信码|verification\s*code|verify\s*code|\bcode\b|\botp\b|\bpin\b)/i;

/** 这条通知是否像验证码类（决定要不要提码 + 桌面端是否直接写剪贴板）。 */
export function looksLikeVerificationNotification(title: string, body: string): boolean {
  return VERIFY_CONTEXT.test(`${title || ''}\n${body || ''}`);
}

export interface NotificationInput {
  packageName: string;
  appName?: string;
  title?: string;
  body?: string;
  postedAt?: number;
  replyable?: boolean;
}

export interface NotificationRecord {
  id: string;
  deviceId: string;
  deviceName: string;
  packageName: string;
  appName: string;
  title: string;
  body: string;
  postedAt: number;
  replyable: boolean;
  /** 命中验证码上下文时提取出的验证码；否则空串 */
  code: string;
  createdAt: number;
}

function rowToRecord(r: any): NotificationRecord {
  return {
    id: r.id,
    deviceId: r.device_id,
    deviceName: r.device_name || '',
    packageName: r.package_name,
    appName: r.app_name || '',
    title: r.title || '',
    body: r.body || '',
    postedAt: Number(r.posted_at) || 0,
    replyable: !!Number(r.replyable),
    code: r.code || '',
    createdAt: Number(r.created_at) || 0,
  };
}

/** 顺手清理：只留最近 MAX_KEEP 条（滚动窗口）。 */
function cleanup(userId: string): void {
  try {
    db.prepare(
      `DELETE FROM device_notification WHERE id IN (
         SELECT id FROM device_notification WHERE user_id = ?
         ORDER BY posted_at DESC LIMIT -1 OFFSET ?
       )`,
    ).run(userId, MAX_KEEP);
  } catch { /* 清理失败不影响主流程 */ }
}

export interface IngestResult {
  accepted: NotificationRecord[];
  /** 校验不过（缺包名 / 空内容 / 重复）被丢弃的条数 */
  skipped: number;
  /** 被包名过滤挡掉的条数 */
  filtered: number;
}

/**
 * 批量入库（移动端上报入口）。逐条守门：包名过滤 → 内容校验 → 去重 → 提码 → 落库 → 广播。
 * 重复上报（Android 重复派发 / 重启重放）按「同包名 + 同标题 + 同正文 + 5 秒内」判重。
 */
export function ingestNotifications(
  userId: string,
  deviceId: string,
  deviceName: string,
  items: NotificationInput[],
): IngestResult {
  const filter = getNotificationFilter(userId);
  const list = Array.isArray(items) ? items.slice(0, MAX_BATCH) : [];
  const now = Date.now();
  const accepted: NotificationRecord[] = [];
  let skipped = 0;
  let filtered = 0;

  const insert = db.prepare(
    `INSERT INTO device_notification
       (id, user_id, device_id, device_name, package_name, app_name, title, body, posted_at, replyable, code, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const dupStmt = db.prepare(
    `SELECT id FROM device_notification
      WHERE user_id = ? AND package_name = ? AND COALESCE(title,'') = ? AND COALESCE(body,'') = ?
        AND ABS(posted_at - ?) < 5000
      LIMIT 1`,
  );

  for (const raw of list) {
    const pkg = String(raw?.packageName || '').trim().slice(0, 128);
    if (!pkg) { skipped++; continue; }
    if (!shouldAcceptPackage(filter, pkg)) { filtered++; continue; }
    const title = String(raw?.title || '').slice(0, MAX_TEXT);
    const body = String(raw?.body || '').slice(0, MAX_TEXT);
    if (!title && !body) { skipped++; continue; }
    // postedAt 由客户端给（系统通知的原始时间）；防未来时间把排序顶乱
    const postedAt = Math.min(Math.max(Number(raw?.postedAt) || now, 0), now + 60_000);

    const dup = dupStmt.get(userId, pkg, title, body, postedAt);
    if (dup) { skipped++; continue; }

    const code = looksLikeVerificationNotification(title, body)
      ? extractVerificationCode(`${title} ${body}`).slice(0, 16)
      : '';

    const id = uuid();
    insert.run(
      id, userId, deviceId, deviceName || null, pkg,
      String(raw?.appName || '').slice(0, 64) || null,
      title || null, body || null, postedAt,
      raw?.replyable ? 1 : 0, code || null, now,
    );
    const rec = rowToRecord(db.prepare('SELECT * FROM device_notification WHERE id = ?').get(id));
    accepted.push(rec);
    // 实时转发给其他设备（来源设备自己不需要再收一遍）
    try {
      publishToChannel(userId, 'notif', rec, { exceptDeviceId: deviceId });
    } catch { /* 通道异常不影响落库 */ }
  }

  cleanup(userId);
  return { accepted, skipped, filtered };
}

/** 增量读取：posted_at > since 的记录（升序），limit 默认 50、上限 200。 */
export function listNotifications(userId: string, limit = 50, since = 0): NotificationRecord[] {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const safeSince = Math.max(Number(since) || 0, 0);
  const rows = db.prepare(
    `SELECT * FROM device_notification WHERE user_id = ? AND posted_at > ? ORDER BY posted_at ASC LIMIT ?`,
  ).all(userId, safeSince, safeLimit) as any[];
  return rows.map(rowToRecord);
}

/** 清空（用户手动「清除」）。返回删除行数。 */
export function clearNotifications(userId: string): number {
  const r = db.prepare('DELETE FROM device_notification WHERE user_id = ?').run(userId);
  return r.changes || 0;
}
