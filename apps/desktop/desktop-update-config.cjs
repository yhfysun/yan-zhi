/**
 * 桌面端在线更新配置（纯 Node，无 Electron 依赖，便于单测）。
 *
 * 所有安装包都内置同一个官方升级域名；用户可在设置页覆盖为任意
 * http(s) 地址，包括 http://192.168.1.10:8080/custom/uri。
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_UPDATE_SERVER_URL = 'https://vigorduovex.xyz';
const UPDATE_API_PREFIX = '/api/desktop-updates';
const RELEASE_CHANNEL_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_BRACKET_RE = /^\[[0-9a-f:.]+\]/i;

function isValidReleaseChannel(value) {
  return RELEASE_CHANNEL_RE.test(String(value || '').trim());
}

function assertReleaseChannel(value) {
  const channel = String(value || '').trim().toLowerCase();
  if (!isValidReleaseChannel(channel)) {
    throw new Error('升级渠道名称不合法');
  }
  return channel;
}

function looksLikeBareHttpTarget(value) {
  const authority = String(value || '').split('/')[0];
  if (/^(?:localhost|127(?:\.\d{1,3}){3})(?::\d+)?$/i.test(authority)) return true;
  if (IPV4_RE.test(authority.split(':')[0]) && /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/.test(authority)) return true;
  if (IPV6_BRACKET_RE.test(value)) return true;
  return false;
}

/**
 * 归一化升级服务基址。
 *
 * - 省略协议时：IP/localhost 默认 http，普通域名默认 https。
 * - 允许端口和 URI 前缀，例如 http://10.0.0.8:3000/update-center。
 * - 禁止账号密码、query 和 hash，避免把升级地址变成任意 URL 容器。
 */
function normalizeUpdateServerUrl(raw, options = {}) {
  const fallback = options.fallback === undefined ? DEFAULT_UPDATE_SERVER_URL : options.fallback;
  let value = String(raw == null ? '' : raw).trim();
  if (!value) value = String(fallback || '').trim();
  if (!value) throw new Error('升级服务地址不能为空');
  if (value.length > 1024) throw new Error('升级服务地址过长');

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    value = `${looksLikeBareHttpTarget(value) ? 'http' : 'https'}://${value}`;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('升级服务地址格式不正确');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('升级服务地址只支持 http:// 或 https://');
  }
  if (!url.hostname) throw new Error('升级服务地址缺少域名或 IP');
  if (url.username || url.password) throw new Error('升级服务地址不能包含账号密码');
  if (url.search || url.hash) throw new Error('升级服务地址不能包含查询参数或锚点');

  const pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return `${url.origin}${pathname === '/' ? '' : pathname}`;
}

function buildDesktopUpdateFeedUrl(serverUrl, channel) {
  const base = normalizeUpdateServerUrl(serverUrl);
  const normalizedChannel = assertReleaseChannel(channel);
  const markerIndex = base.lastIndexOf(UPDATE_API_PREFIX);
  if (markerIndex >= 0) {
    const suffix = base.slice(markerIndex);
    if (suffix === UPDATE_API_PREFIX || /^\/api\/desktop-updates\/[a-z0-9-]+$/.test(suffix)) {
      return `${base.slice(0, markerIndex)}${UPDATE_API_PREFIX}/${normalizedChannel}`;
    }
  }
  return `${base}${UPDATE_API_PREFIX}/${normalizedChannel}`;
}

function releaseChannelLabel(channel) {
  switch (channel) {
    case 'network': return '网络版';
    case 'local-personal': return '本地个人版';
    case 'local-enterprise': return '本地企业版';
    case 'desktop-basic': return '桌面基础版';
    case 'desktop-pro': return '桌面高级版';
    case 'desktop-lite': return '桌面精简版';
    default: return channel || '未知渠道';
  }
}

/**
 * 解析当前安装包对应的升级渠道。
 *
 * 打包脚本会把权威值写进 edition.json.releaseChannel；缺失时按运行形态兜底，
 * 兼容升级前已安装的旧版本或开发态。
 */
function resolveDesktopReleaseChannel(input = {}) {
  const config = input.editionConfig && typeof input.editionConfig === 'object'
    ? input.editionConfig
    : {};
  const env = input.env && typeof input.env === 'object' ? input.env : {};
  const fromConfig = String(config.releaseChannel || '').trim().toLowerCase();
  if (isValidReleaseChannel(fromConfig)) return fromConfig;

  const fromEnv = String(env.YZ_RELEASE_CHANNEL || '').trim().toLowerCase();
  if (isValidReleaseChannel(fromEnv)) return fromEnv;

  if (input.hasLocalBackend === false || String(env.YZ_SHELL_DEV || '') === '1') {
    return 'network';
  }

  const localFlavor = String(env.YZ_LOCAL_FLAVOR || '').trim().toLowerCase();
  if (localFlavor === 'personal') return 'local-personal';
  if (localFlavor === 'enterprise') return 'local-enterprise';

  if (config.productMode === 'personal') return 'local-personal';
  if (String(config.artifactSuffix || '').includes('local-enterprise')) return 'local-enterprise';

  const edition = String(config.edition || 'pro').trim().toLowerCase();
  if (edition === 'lite' || edition === 'basic' || edition === 'pro') {
    return `desktop-${edition}`;
  }
  return 'desktop-pro';
}

function readUpdateServerOverride(configPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const raw = parsed && typeof parsed.serverUrl === 'string' ? parsed.serverUrl.trim() : '';
    if (!raw) return '';
    return normalizeUpdateServerUrl(raw);
  } catch {
    return '';
  }
}

function writeUpdateServerOverride(configPath, rawUrl) {
  const value = String(rawUrl == null ? '' : rawUrl).trim();
  if (!value) {
    try { fs.rmSync(configPath, { force: true }); } catch { /* ignore */ }
    return '';
  }
  const normalized = normalizeUpdateServerUrl(value);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmp = `${configPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify({ serverUrl: normalized }, null, 2)}\n`, 'utf8');
  try {
    fs.renameSync(tmp, configPath);
  } catch {
    fs.copyFileSync(tmp, configPath);
    fs.rmSync(tmp, { force: true });
  }
  return normalized;
}

function resolveEffectiveUpdateServerUrl(configPath, fallback = DEFAULT_UPDATE_SERVER_URL) {
  const override = configPath ? readUpdateServerOverride(configPath) : '';
  return override || normalizeUpdateServerUrl(fallback);
}

module.exports = {
  DEFAULT_UPDATE_SERVER_URL,
  UPDATE_API_PREFIX,
  isValidReleaseChannel,
  normalizeUpdateServerUrl,
  buildDesktopUpdateFeedUrl,
  releaseChannelLabel,
  resolveDesktopReleaseChannel,
  readUpdateServerOverride,
  writeUpdateServerOverride,
  resolveEffectiveUpdateServerUrl,
};
