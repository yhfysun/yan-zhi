/**
 * scripts/lib/slim-assets.cjs 的守门测试。
 *
 * 重点验证「绝不删除，只 move-to-hold」这条安全边界，以及判定优先级：
 *   always > requireFlag > modes > plugins > 未知归属（安全默认 = 保留）
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  resolveAssetPlan,
  stageAssets,
  restoreAssets,
  verifyStaged,
  verifyRestored,
  pruneDistAssets,
  verifyDistPruned,
} = require('../lib/slim-assets.cjs');

function makeRepo(assets) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-slim-assets-'));
  for (const rel of assets) {
    const full = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, `content of ${rel}`, 'utf8');
  }
  return root;
}

const CATALOG = {
  assets: [
    { id: 'python', path: 'res/python', requireFlag: 'with-python', plugins: ['computer-use'] },
    { id: 'ds', path: 'web/public/design-studio', public: 'design-studio', modes: ['design-studio'] },
    { id: 'learn', path: 'web/public/phonics-audio', public: 'phonics-audio', modes: ['learning'] },
    { id: 'skins', path: 'server/assets/plugin-assets', plugins: ['skins'] },
    { id: 'unknown', path: 'web/public/textures' },
    { id: 'always', path: 'web/public/base', always: true },
  ],
};

test('resolveAssetPlan 判定优先级：always > requireFlag > modes > plugins > 未知保留', () => {
  const root = makeRepo([
    'res/python/a.txt',
    'web/public/design-studio/a.txt',
    'web/public/phonics-audio/a.txt',
    'server/assets/plugin-assets/a.txt',
    'web/public/textures/a.txt',
    'web/public/base/a.txt',
  ]);

  const plan = resolveAssetPlan({
    catalog: CATALOG,
    modes: ['office', 'design-studio'],
    plugins: ['office-core', 'design-studio'],
    flags: { 'with-python': false },
    root,
  });

  const keepIds = plan.keep.map((a) => a.id).sort();
  const stageIds = plan.stage.map((a) => a.id).sort();
  const distIds = plan.distPrune.map((a) => a.id).sort();
  // requireFlag 优先于 plugins：没开 --with-python 就移出，哪怕选了 computer-use
  assert.deepEqual(stageIds, ['python', 'skins']);
  // ★ 带 public 字段的资源走「剪 dist」通道，**不动源码**
  assert.deepEqual(distIds, ['learn']);
  assert.deepEqual(keepIds, ['always', 'ds', 'unknown']);
});

test('requireFlag 打开时保留（--with-python）', () => {
  const root = makeRepo(['res/python/a.txt']);
  const plan = resolveAssetPlan({
    catalog: CATALOG,
    modes: [],
    plugins: [],
    flags: { 'with-python': true },
    root,
  });
  assert.ok(plan.keep.some((a) => a.id === 'python'));
});

test('不存在的资源进 missing，不参与 keep/stage', () => {
  const root = makeRepo(['web/public/design-studio/a.txt']);
  const plan = resolveAssetPlan({ catalog: CATALOG, modes: [], plugins: [], flags: {}, root });
  assert.ok(plan.missing.some((a) => a.id === 'python'));
  assert.ok(!plan.stage.some((a) => a.id === 'python'));
});

test('assumePresent：不存在的也算「应移出」（verify 阶段用，否则断言变永真）', () => {
  const root = makeRepo([]);
  const plan = resolveAssetPlan({
    catalog: CATALOG,
    modes: ['office'],
    plugins: ['office-core'],
    flags: {},
    assumePresent: true,
    root,
  });
  assert.equal(plan.missing.length, 0);
  // ★ public 资源不再进 stage（走剪 dist 通道），但同样必须被算进「应移出」，
  //   否则 verifyDistPruned 会拿到空数组 → 断言变永真。
  assert.ok(plan.distPrune.some((a) => a.id === 'ds'));
  assert.ok(plan.stage.some((a) => a.id === 'python'));
});

test('stage → verifyStaged → restore → verifyRestored 全链路可逆（绝不删除）', () => {
  const root = makeRepo([
    'res/python/a.txt',
    'server/assets/plugin-assets/a.txt',
    'web/public/design-studio/a.txt',
    'web/public/base/a.txt',
  ]);
  const holdRoot = path.join(root, 'tmp', 'slim-assets-hold');

  const plan = resolveAssetPlan({
    catalog: CATALOG,
    modes: ['office'],
    plugins: ['office-core'],
    flags: {},
    root,
  });
  // move-to-hold 通道只收非 public 资源
  assert.deepEqual(plan.stage.map((a) => a.id).sort(), ['python', 'skins']);

  const staged = stageAssets({ stage: plan.stage, holdRoot, root, log: () => {} });
  assert.equal(staged.moved.length, 2);

  // 原位已空
  assert.equal(fs.existsSync(path.join(root, 'res', 'python')), false);
  assert.equal(fs.existsSync(path.join(root, 'server', 'assets', 'plugin-assets')), false);
  // public 资源走剪 dist 通道，源码**不动**
  assert.equal(fs.existsSync(path.join(root, 'web', 'public', 'design-studio', 'a.txt')), true);
  // 保留项原封不动
  assert.equal(fs.existsSync(path.join(root, 'web', 'public', 'base', 'a.txt')), true);
  // 内容在 hold 里（不是被删）
  assert.equal(fs.existsSync(path.join(holdRoot, 'res', 'python', 'a.txt')), true);

  assert.deepEqual(verifyStaged({ stage: plan.stage, root }), []);

  const restored = restoreAssets({ holdRoot, root, log: () => {} });
  assert.equal(restored.failed.length, 0);
  assert.equal(restored.restored.length, 2);
  assert.equal(fs.existsSync(path.join(root, 'res', 'python', 'a.txt')), true);
  assert.equal(fs.existsSync(path.join(root, 'server', 'assets', 'plugin-assets', 'a.txt')), true);
  assert.deepEqual(verifyRestored({ holdRoot }), []);
});

test('verifyStaged 抓得到「该移出却仍在原位」', () => {
  const root = makeRepo(['web/public/design-studio/a.txt']);
  const leftover = verifyStaged({ stage: [{ id: 'ds', path: 'web/public/design-studio' }], root });
  assert.deepEqual(leftover, ['web/public/design-studio']);
});

test('dryRun 不动文件', () => {
  const root = makeRepo(['res/python/a.txt']);
  const holdRoot = path.join(root, 'tmp', 'slim-assets-hold');
  const r = stageAssets({
    stage: [{ id: 'python', path: 'res/python' }],
    holdRoot,
    dryRun: true,
    root,
    log: () => {},
  });
  assert.equal(r.moved.length, 1);
  assert.equal(fs.existsSync(path.join(root, 'res', 'python', 'a.txt')), true);
  assert.equal(fs.existsSync(holdRoot), false);
});

test('public 资源：只剪 dist，源码一个字节都不动（dev Vite 持有句柄也能跑）', () => {
  const root = makeRepo([
    'web/public/design-studio/a.txt',
    'web/public/phonics-audio/b.txt',
    'web/public/textures/c.txt',
  ]);
  const dist = path.join(root, 'out');
  for (const rel of ['design-studio/a.txt', 'phonics-audio/b.txt', 'textures/c.txt']) {
    const f = path.join(dist, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'built', 'utf8');
  }

  const plan = resolveAssetPlan({
    catalog: CATALOG,
    modes: ['office'],
    plugins: ['office-core'],
    flags: {},
    root,
  });
  assert.deepEqual(plan.distPrune.map((a) => a.id), ['ds', 'learn']);
  assert.deepEqual(plan.stage, []);

  const pruned = pruneDistAssets({ distDirs: [dist], assets: plan.distPrune, log: () => {} });
  assert.equal(pruned.removed.length, 2);
  assert.ok(pruned.bytes > 0);

  // 产物里没了
  assert.equal(fs.existsSync(path.join(dist, 'design-studio')), false);
  assert.equal(fs.existsSync(path.join(dist, 'phonics-audio')), false);
  assert.deepEqual(verifyDistPruned({ distDirs: [dist], assets: plan.distPrune }), []);
  // 基座资源仍在产物
  assert.equal(fs.existsSync(path.join(dist, 'textures', 'c.txt')), true);
  // ★ 源码一个字节都没动（这是选剪 dist 而不是 move-to-hold 的全部理由）
  assert.equal(fs.existsSync(path.join(root, 'web', 'public', 'design-studio', 'a.txt')), true);
  assert.equal(fs.existsSync(path.join(root, 'web', 'public', 'phonics-audio', 'b.txt')), true);
});

test('verifyDistPruned 抓得到「该剪却仍在产物里」', () => {
  const root = makeRepo([]);
  const dist = path.join(root, 'out');
  fs.mkdirSync(path.join(dist, 'design-studio'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'design-studio', 'a.txt'), 'x', 'utf8');
  const leftover = verifyDistPruned({ distDirs: [dist], assets: [{ public: 'design-studio' }] });
  assert.equal(leftover.length, 1);
  assert.match(leftover[0], /design-studio/);
});

test('restore 幂等：没移过就什么都不做', () => {
  const root = makeRepo([]);
  const r = restoreAssets({ holdRoot: path.join(root, 'tmp', 'nope'), root, log: () => {} });
  assert.deepEqual(r, { restored: [], skipped: [], failed: [] });
});

test('stage 失败时清单已落盘 → 崩溃可回滚（清单前置）', () => {
  const root = makeRepo(['res/python/a.txt', 'server/assets/plugin-assets/a.txt']);
  const holdRoot = path.join(root, 'tmp', 'slim-assets-hold');
  const plan = resolveAssetPlan({
    catalog: CATALOG,
    modes: ['office'],
    plugins: ['office-core'],
    flags: {},
    root,
  });
  // 第二次 rename 抛 EPERM（模拟被 dev Vite / 杀软占用）
  let calls = 0;
  const realFs = require('node:fs');
  const flakyFs = {
    ...realFs,
    renameSync: (src, dest) => {
      calls += 1;
      if (calls > 1) {
        const err = new Error('EPERM: operation not permitted');
        err.code = 'EPERM';
        throw err;
      }
      return realFs.renameSync(src, dest);
    },
  };
  assert.throws(
    () => stageAssets({ stage: plan.stage, holdRoot, root, fs: flakyFs, log: () => {} }),
    /移出 .* 失败/,
  );
  // 清单里记的是**完整计划**（含还没移成功的第二项）→ restore 能把两项都处理掉
  const manifest = JSON.parse(realFs.readFileSync(path.join(holdRoot, 'hold-manifest.json'), 'utf8'));
  assert.equal(manifest.moved.length, plan.stage.length);

  // 回滚：已移出的那项回到原位；未移出的那项原位本就在，restore 跳过不覆盖
  const r = restoreAssets({ holdRoot, root, log: () => {} });
  assert.equal(r.failed.length, 0);
  assert.equal(realFs.existsSync(path.join(root, 'res', 'python', 'a.txt')), true);
  assert.equal(realFs.existsSync(path.join(root, 'server', 'assets', 'plugin-assets', 'a.txt')), true);
});

test('restore 不覆盖原位已存在的目录（宁可不恢复，也不拿旧副本盖掉用户的）', () => {
  const root = makeRepo(['res/python/a.txt']);
  const holdRoot = path.join(root, 'tmp', 'slim-assets-hold');
  // 手工造一个 hold：清单 + 副本
  const heldFile = path.join(holdRoot, 'res', 'python', 'a.txt');
  fs.mkdirSync(path.dirname(heldFile), { recursive: true });
  fs.writeFileSync(heldFile, 'content of res/python (held)', 'utf8');
  fs.writeFileSync(
    path.join(holdRoot, 'hold-manifest.json'),
    JSON.stringify({ moved: [{ id: 'python', path: 'res/python', bytes: 1 }] }),
    'utf8',
  );
  const r = restoreAssets({ holdRoot, root, log: () => {} });
  assert.deepEqual(r.restored, []);
  assert.deepEqual(r.skipped, ['res/python']);
  // 原位内容未被替换
  assert.equal(fs.readFileSync(path.join(root, 'res', 'python', 'a.txt'), 'utf8'), 'content of res/python/a.txt');
});
