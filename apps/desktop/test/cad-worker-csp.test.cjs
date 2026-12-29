const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const {
  buildCadWorkerCsp,
  isCadWorkerScriptUrl,
} = require('../cad-worker-csp.cjs');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');

describe('CAD Worker CSP', () => {
  test('只命中生产 worker chunk 与 Vite 开发 worker 入口', () => {
    assert.strictEqual(
      isCadWorkerScriptUrl('file:///C:/APP/yan-zhi/resources/app.asar/dist/assets/cadWorker-B1hkB1FN.js'),
      true,
    );
    assert.strictEqual(
      isCadWorkerScriptUrl('http://127.0.0.1:1420/assets/cadWorker-B1hkB1FN.js?rev=1'),
      true,
    );
    assert.strictEqual(
      isCadWorkerScriptUrl('http://127.0.0.1:1420/src/components/cnc-studio/cad/cadWorker.ts?worker_file&type=module'),
      true,
    );

    assert.strictEqual(
      isCadWorkerScriptUrl('file:///C:/APP/yan-zhi/resources/app.asar/dist/assets/index-abc123.js'),
      false,
    );
    assert.strictEqual(
      isCadWorkerScriptUrl('http://127.0.0.1:1420/assets/not-cadWorker-abc.js'),
      false,
    );
    assert.strictEqual(
      isCadWorkerScriptUrl('http://127.0.0.1:1420/src/components/cnc-studio/cad/otherWorker.ts'),
      false,
    );
  });

  test('Worker 策略同时允许动态函数和 WebAssembly，主窗口策略仍不开放 unsafe-eval', () => {
    const workerCsp = buildCadWorkerCsp({
      apiOrigin: 'http://127.0.0.1:3001',
      apiPort: 3001,
    });
    assert.match(workerCsp, /default-src 'none'/);
    assert.match(workerCsp, /script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'/);
    assert.match(workerCsp, /connect-src 'self' http:\/\/127\.0\.0\.1:3001 http:\/\/localhost:3001/);
    assert.match(workerCsp, /object-src 'none'/);

    const cspBlock = MAIN.slice(
      MAIN.indexOf('const csp = isDev'),
      MAIN.indexOf('const cadWorkerCsp'),
    );
    assert.doesNotMatch(
      cspBlock,
      /(?<!wasm-)unsafe-eval/,
      '主窗口 CSP 不得为了 CAD 全局开放 unsafe-eval',
    );
  });

  test('main.cjs 在通用响应头覆盖之前给 CAD Worker 下发专用策略', () => {
    const branch = MAIN.indexOf('if (isCadWorkerScriptUrl(details.url))');
    const generic = MAIN.indexOf("'Content-Security-Policy': [csp]");
    assert.ok(branch > 0, '找不到 CAD Worker 专用 CSP 分支');
    assert.ok(generic > branch, 'CAD Worker 分支必须位于通用 CSP 覆盖之前');
    assert.match(
      MAIN.slice(branch, generic),
      /'Content-Security-Policy': \[cadWorkerCsp\]/,
    );
  });
});
