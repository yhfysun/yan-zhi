/**
 * plugin-host-stub.test.cjs — 钉住 build-plugins 的 manifest 宿主桥桩。
 *
 * 回归背景（2026-12-05 CI 打包失败）：clip-mode 的后端模块图在 import 阶段就会执行
 * llm-task-manager → db.prepare(...).run(...)。旧桩 `get: () => () => undefined` 只撑一层，
 * prepare() 返回 undefined，.run() 抛「Cannot read properties of undefined」，
 * build-plugins 直接 exit 1 → macOS / Windows 两个打包 job 同时挂掉。
 *
 * 这里真 import 构建脚本并调用同一个 makeHostStub（不是复制一份桩），
 * 保证测试与打包链路共用同一实现。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const buildPluginsUrl = pathToFileURL(
  path.join(__dirname, '..', 'scripts', 'build-plugins.mjs'),
).href;

test('宿主桥桩撑住 db.prepare(...).run(...) 的模块级链式调用', async () => {
  const { makeHostStub } = await import(buildPluginsUrl);
  const host = makeHostStub();

  assert.doesNotThrow(() => host.db.prepare('select 1').run());
  assert.doesNotThrow(() => host.db.prepare('select 1').get());
  assert.doesNotThrow(() => host.db.prepare('select 1').all());
});

test('链式桩任意深度都返回可继续调用的自身', async () => {
  const { makeHostStub } = await import(buildPluginsUrl);
  const host = makeHostStub();

  let value = host.db;
  for (let depth = 0; depth < 12; depth += 1) {
    value = value[`level${depth}`](depth);
    assert.equal(typeof value, 'function', `第 ${depth + 1} 层后仍应可调用`);
  }
  assert.doesNotThrow(() => value.run());
});

test('链式桩不会被 await 当 thenable 反复解析，也能参与字符串/数值转换', async () => {
  const { makeHostStub } = await import(buildPluginsUrl);
  const host = makeHostStub();

  assert.equal(host.db.then, undefined);
  assert.equal(await host.db, host.db);
  assert.equal(String(host.db), '');
  assert.equal(Number(host.db), 0);
});

test('宿主桥其余字段保持兼容：logger / dataDir 常量 / 未知属性兜底', async () => {
  const { makeHostStub } = await import(buildPluginsUrl);
  const host = makeHostStub();

  const logger = host.createLogger();
  assert.doesNotThrow(() => {
    logger.info('x');
    logger.warn('x');
    logger.error('x');
    logger.debug('x');
    logger.child().info('x');
  });
  assert.equal(typeof host.dataDir, 'string');
  assert.notEqual(host.dataDir, '');
  // 未知属性走外层兜底：返回函数且调用不炸
  assert.doesNotThrow(() => host.someFutureHostApi());
});
