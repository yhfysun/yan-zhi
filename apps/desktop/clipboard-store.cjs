/**
 * 剪贴板历史的纯数据变换(2026-10-29,P2 分组与标签 + P1 保留时长)。
 *
 * 单独成模块只为一件事:这些逻辑会**删数据**(超期清理)或**改用户输入**(分组名/标签归一化),
 * 放进 14000 行的 main.cjs 里既没法测也没法审。这里不碰 fs / Electron,
 * node --test 可以直接覆盖;main.cjs 负责读写文件与删图片资产。
 */

const MAX_TAG_LEN = 20;      // 单个标签长度上限(超出截断,避免条目行被撑爆)
const MAX_TAGS = 8;          // 单条最多标签数
const MAX_GROUP_NAME = 24;   // 分组名长度上限

/** 分组名:去首尾空白、折叠内部连续空白、超长截断;空串表示无效 */
function normalizeGroupName(name) {
  const n = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
  if (!n) return '';
  return n.slice(0, MAX_GROUP_NAME);
}

/**
 * 标签归一化:支持数组或「逗号/空格分隔的字符串」,去掉前导 #,
 * 大小写不敏感去重,限制数量与长度。返回新数组(不改入参)。
 */
function normalizeTags(input) {
  const arr = Array.isArray(input) ? input : String(input == null ? '' : input).split(/[,，、\s]+/);
  const out = [];
  for (const raw of arr) {
    const t = String(raw == null ? '' : raw).replace(/^#+/, '').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const v = t.slice(0, MAX_TAG_LEN);
    if (out.some((x) => x.toLowerCase() === v.toLowerCase())) continue;
    out.push(v);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/**
 * 敏感内容识别(2026-12-10 从 main.cjs 收编到本模块):
 * 私钥 / AWS AK / OpenAI 风格 key / JWT。
 * ★ 同一语义一处实现 —— 服务端 services/clipboard-sync.ts 是同口径复刻(注释互指),
 *   本地采集跳过是第一道门,服务端拒绝入库是最终守门员;两份正则清单不得各自漂移。
 */
const CLIP_SENSITIVE_RULES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
];

function looksSensitiveText(text) {
  return CLIP_SENSITIVE_RULES.some((re) => re.test(String(text || '')));
}

/* ===== 跨设备同步(2026-12-10,P0) =====
 * 口径对齐 TwinDesk 的 newest copy wins:任意一端复制,其余设备都能粘贴。
 * 本模块只做数据变换(判重/归一化/合并),网络与文件 IO 在 main.cjs。
 */

/** 可同步的条目类型:file 不同步(文件互传是后续独立能力),其余文本类 + 图片同步 */
const SYNCABLE_KINDS = new Set(['text', 'link', 'color', 'json', 'code', 'html', 'image']);

/** 与服务端 services/clipboard-sync.ts 同上限:超限内容不推送(本地历史照常保留) */
const SYNC_MAX_TEXT = 100 * 1024;
const SYNC_MAX_HTML = 256 * 1024;
const SYNC_MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * 判断本地条目是否应推送到同步池。
 * 返回 { ok, reason } —— ok=false 时 reason 是人话,直接进日志。
 */
function shouldSyncItem(item, opts) {
  const skipSensitive = !opts || opts.skipSensitive !== false;
  if (!item) return { ok: false, reason: '空条目' };
  if (!SYNCABLE_KINDS.has(item.kind)) return { ok: false, reason: `类型 ${item.kind} 不在同步范围` };
  const text = String(item.text || '');
  const html = String(item.html || '');
  if (item.kind === 'image') {
    const size = Number(item.size) || 0;
    if (!size) return { ok: false, reason: '图片缺少体积,无法同步' };
    if (size > SYNC_MAX_IMAGE_BYTES) return { ok: false, reason: `图片 ${(size / 1048576).toFixed(1)}MB 超过同步上限 8MB` };
    return { ok: true, reason: '' };
  }
  if (!text && !html) return { ok: false, reason: '文本与富文本均为空' };
  if (text.length > SYNC_MAX_TEXT) return { ok: false, reason: `文本 ${(text.length / 1024).toFixed(0)}KB 超过同步上限 100KB` };
  if (skipSensitive && looksSensitiveText(text)) return { ok: false, reason: '敏感内容,不同步' };
  if (skipSensitive && looksSensitiveText(html)) return { ok: false, reason: '富文本命中敏感内容,不同步' };
  return { ok: true, reason: '' };
}

/**
 * 构造 push body(与 POST /api/clipboard-sync/push 入参对齐)。
 * imageBase64 由调用方读 imageFile 后填入(纯函数不碰 fs)。
 */
function clipSyncBody(item, identity) {
  const id = identity || {};
  const body = {
    deviceId: String(id.deviceId || ''),
    deviceName: String(id.deviceName || ''),
    platform: String(id.platform || ''),
    kind: item.kind === 'image' ? 'image' : (item.html ? 'html' : 'text'),
    text: String(item.text || ''),
    html: String(item.html || ''),
    sourceApp: String(item.sourceApp || ''),
  };
  if (item.kind === 'image') body.imageBase64 = String(item._imageBase64 || '');
  return body;
}

/**
 * 内容级判重:本地 hash 口径(clipHash,含类型前缀)与服务端 hashOf 口径不同,
 * 不能只比 hash —— 文本比全文,图片比 imageSha1(图片原始字节的 sha1,采集时随条目落库)。
 * 返回 true 表示「同一条内容」,合并/采集去重共用这一份判定。
 */
function sameClipContent(a, b) {
  if (!a || !b) return false;
  if (a.syncHash && b.syncHash) return a.syncHash === b.syncHash;
  if (a.hash && b.hash && a.hash === b.hash) return true;
  const aImg = a.imageSha1 || (a.origin === 'remote' ? a.imageSha1 : '');
  const bImg = b.imageSha1 || '';
  if (aImg && bImg) return aImg === bImg;
  const at = String(a.text || '');
  const bt = String(b.text || '');
  // 文本类:双方都有正文才比(空文本条目交给 hash/图片维度)
  if (at && bt) return at === bt && (a.kind !== 'file' && b.kind !== 'file');
  return false;
}

/**
 * 归一化远端条目(服务端 clipboard_sync_item 行)→ 本地条目结构。
 * 字段不全/类型不认识的条目直接判废返回 null,不让半条脏数据进本地历史。
 * assetUrl 透传给调用方下载落盘(纯函数不碰网络);下载成功后调用方填 imageFile/thumb。
 */
function normalizeSyncEntry(entry, opts) {
  const now = (opts && opts.now) || Date.now();
  if (!entry || typeof entry !== 'object') return null;
  const kind = String(entry.kind || '');
  // 服务端只产 text/html/image 三种,其它一律丢弃。此前先经 SYNCABLE_KINDS 映射再判断,
  // 'file' 会被三元映射成 'text' 漏过判废(测试抓出),改为直接白名单。
  if (kind !== 'text' && kind !== 'html' && kind !== 'image') return null;
  const text = String(entry.text || '');
  const html = String(entry.html || '');
  if (kind !== 'image' && !text && !html) return null;
  const createdAt = Number(entry.createdAt);
  const localKind = kind === 'image' ? 'image' : 'text';
  return {
    id: 'r_' + (Number.isFinite(createdAt) ? createdAt.toString(36) : now.toString(36)) + Math.random().toString(36).slice(2, 7),
    kind: localKind,
    hash: String(entry.hash || ''),
    syncHash: String(entry.hash || ''),
    imageSha1: kind === 'image' ? String(entry.imageSha1 || '') : '',
    text,
    html,
    imageFile: '',
    thumb: '',
    assetUrl: String(entry.assetUrl || ''),
    size: Number(entry.bytes) || (localKind === 'image' ? 0 : text.length),
    origin: 'remote',
    deviceId: String(entry.deviceId || '').slice(0, 64),
    deviceName: String(entry.deviceName || '').slice(0, 64),
    sourceApp: String(entry.sourceApp || ''),
    createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : now,
    pinned: false,
  };
}

/**
 * 合并远端条目进本地列表。
 * 规则(方案 P0 定稿):
 *   · 内容判重用 sameClipContent —— 本地已有同内容条目 → 跳过(不覆盖本地 pinned/groupId/tags);
 *   · 远端条目永不置顶,新条目按 createdAt 插入(批量到达时保持时间序);
 *   · 超出 maxItems 的旧条目被裁掉(调用方的持久化逻辑再负责删图片资产)。
 * 返回 { items, added } —— items 是新数组,不改入参。
 */
function mergeRemoteItems(localItems, entries, opts) {
  const maxItems = (opts && Number(opts.maxItems)) || 500;
  const list = Array.isArray(localItems) ? localItems.slice() : [];
  const incoming = (Array.isArray(entries) ? entries : [])
    .map((e) => (e && e.origin === 'remote' ? e : normalizeSyncEntry(e, opts)))
    .filter(Boolean);
  const added = [];
  for (const e of incoming) {
    if (list.some((l) => sameClipContent(l, e))) continue;
    list.unshift(e);
    added.push(e);
  }
  // 保持时间序:同批次多条远端条目按 createdAt 重的在前(与新采集「插最前」口径一致)
  if (added.length > 1) {
    const addIds = new Set(added.map((x) => x.id));
    const others = list.filter((x) => !addIds.has(x.id));
    const batch = added.slice().sort((a, b) => b.createdAt - a.createdAt);
    list.length = 0;
    list.push(...batch, ...others);
  }
  // 上限裁剪:置顶保护与 main.cjs pruneClipItems 同口径(远端条目永不置顶,裁掉不留副作用)
  let overflow = 0;
  for (let i = list.length - 1; i >= 0 && list.length > maxItems; i--) {
    if (list[i].pinned) continue;
    list.splice(i, 1);
    overflow++;
  }
  return { items: list, added, overflow };
}

/**
 * 超期清理:只清理**非置顶**条目,置顶永久保留。
 * retentionDays <= 0 表示「永久」(不做任何清理)。
 * 边界:createdAt 恰好等于截止时间 → 保留(用 < 而不是 <=,避免定时器抖动误删当天的条目)。
 * 返回 { kept, removed },removed 交给调用方删图片资产与注销快捷键。
 */
function pruneByAge(items, retentionDays, now) {
  const days = Number(retentionDays) || 0;
  const list = Array.isArray(items) ? items : [];
  if (days <= 0) return { kept: list.slice(), removed: [] };
  const cutoff = (Number(now) || Date.now()) - days * 86400000;
  const kept = [];
  const removed = [];
  for (const it of list) {
    if (!it) continue;
    // createdAt 缺失/非法(NaN)时 `NaN < cutoff` 为 false → 保留:时间未知不替用户删数据
    if (it.pinned || !(Number(it.createdAt) < cutoff)) kept.push(it);
    else removed.push(it);
  }
  return { kept, removed };
}

module.exports = {
  normalizeGroupName,
  normalizeTags,
  pruneByAge,
  looksSensitiveText,
  shouldSyncItem,
  clipSyncBody,
  sameClipContent,
  normalizeSyncEntry,
  mergeRemoteItems,
  SYNC_MAX_TEXT,
  SYNC_MAX_HTML,
  SYNC_MAX_IMAGE_BYTES,
  MAX_TAG_LEN,
  MAX_TAGS,
  MAX_GROUP_NAME,
};
