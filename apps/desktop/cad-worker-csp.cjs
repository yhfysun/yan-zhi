'use strict';

// `replicad-opencascadejs` 的 Embind 胶水代码通过 new Function 生成绑定函数。
// 只把专用 CAD Worker 的响应放进较小的宽限策略，主窗口 CSP 仍禁止 unsafe-eval。
const CAD_WORKER_PATH_PATTERNS = [
  /\/assets\/cadWorker(?:-[A-Za-z0-9_-]+)?\.js$/i,
  /\/src\/components\/cnc-studio\/cad\/cadWorker\.ts$/i,
];

function isCadWorkerScriptUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return false;

  let pathname = value;
  try {
    pathname = new URL(value).pathname;
  } catch {
    pathname = value.split(/[?#]/, 1)[0];
  }
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // 保留原始路径，交给下方的精确后缀规则判定。
  }

  const normalized = pathname.replace(/\\/g, '/');
  return CAD_WORKER_PATH_PATTERNS.some((pattern) => pattern.test(normalized));
}

function buildCadWorkerCsp({ apiOrigin, apiPort } = {}) {
  const connectSources = ["'self'"];
  for (const origin of [
    apiOrigin,
    apiPort ? `http://localhost:${apiPort}` : '',
  ]) {
    const normalized = String(origin || '').trim().replace(/\/+$/, '');
    if (normalized && !connectSources.includes(normalized)) {
      connectSources.push(normalized);
    }
  }

  return [
    "default-src 'none'",
    "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'",
    `connect-src ${connectSources.join(' ')}`,
    "img-src 'self' data: blob:",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');
}

module.exports = {
  buildCadWorkerCsp,
  isCadWorkerScriptUrl,
};
